import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { conectarEndpointProprio, descobrirEndpoint } from '../server/endpointProprio';
import { app } from '../server/index';
import { ErroHttp } from '../server/limite';
import { MENSAGEM_CHAVE_RECUSADA } from '../server/providers';
import { validarEndereco } from '../server/security';
import { configurarPastaDados, lerBanco, type ProvedorInterno } from '../server/store';

describe('endereço do endpoint próprio (personalizado)', () => {
  it('aceita http remoto e rede privada só no personalizado', async () => {
    await expect(validarEndereco('http://198.51.100.20:8080/v1', 'personalizado')).resolves.toBeInstanceOf(URL);
    await expect(validarEndereco('http://192.168.1.5:8080/v1', 'personalizado')).resolves.toBeInstanceOf(URL);
    await expect(validarEndereco('https://10.0.0.7/v1', 'personalizado')).resolves.toBeInstanceOf(URL);
  });

  it('continua recusando metadados de nuvem e link-local', async () => {
    for (const endereco of [
      'http://169.254.169.254/latest',
      'http://169.254.10.1/v1',
      'http://[::ffff:169.254.169.254]/',
      'http://[fd00:ec2::254]/',
      'http://[fe80::1]/v1',
      'http://0.0.0.0:8080/v1',
      'http://metadata.google.internal/'
    ]) {
      await expect(validarEndereco(endereco, 'personalizado'), endereco).rejects.toThrow();
    }
  });

  it('os outros tipos não mudam', async () => {
    await expect(validarEndereco('http://198.51.100.20/v1', 'openai')).rejects.toThrow(/HTTPS/);
    await expect(validarEndereco('https://192.168.1.5/v1', 'openai')).rejects.toThrow(/rede privada/);
  });
});

const LISTA_OPENAI = { object: 'list', data: [{ id: 'modelo-a', object: 'model' }, { id: 'modelo-b', object: 'model' }] };
const LISTA_ANTHROPIC = { data: [{ type: 'model', id: 'claude-x', display_name: 'Claude X' }], has_more: false, first_id: 'claude-x', last_id: 'claude-x' };

/** Responde conforme o caminho e a autenticação; anota cada GET. */
function lerFalso(regras: (p: ProvedorInterno) => unknown) {
  const chamadas: string[] = [];
  const ler = async (p: ProvedorInterno) => {
    chamadas.push(`${p.autenticacao} ${p.caminhoModelos}`);
    const r = regras(p);
    if (r instanceof Error) throw r;
    return r;
  };
  return { ler, chamadas };
}

describe('descoberta do endpoint próprio', () => {
  it('OpenAI em /models com bearer', async () => {
    const { ler, chamadas } = lerFalso(() => LISTA_OPENAI);
    const d = await descobrirEndpoint({ baseUrl: 'https://gw.exemplo.com/v1/', chave: 'sk-teste' }, { ler });
    expect(d).toMatchObject({ baseUrl: 'https://gw.exemplo.com/v1', autenticacao: 'bearer', formato: 'openai', caminhoModelos: '/models', caminhoGeracao: '/chat/completions', semCriptografia: false });
    expect(d.modelos.map(m => [m.id, m.protocolo])).toEqual([['modelo-a', 'openai-chat'], ['modelo-b', 'openai-chat']]);
    expect(chamadas).toEqual(['bearer /models']);
  });

  it('base terminando em /v1 não repete o mesmo GET em /v1/models', async () => {
    const { ler, chamadas } = lerFalso(() => new Error('O provedor respondeu com o código 404.'));
    await expect(descobrirEndpoint({ baseUrl: 'https://gw.exemplo.com/v1', chave: 'k' }, { ler })).rejects.toMatchObject({ status: 502 });
    expect(chamadas).toEqual(['bearer /models', 'x-api-key /models']);
  });

  it('bearer recusado e Anthropic em /v1/models com x-api-key', async () => {
    const { ler } = lerFalso(p => {
      if (p.autenticacao === 'bearer') return new Error(MENSAGEM_CHAVE_RECUSADA);
      if (p.caminhoModelos === '/models') return new Error('O provedor respondeu com o código 404.');
      return LISTA_ANTHROPIC;
    });
    const d = await descobrirEndpoint({ baseUrl: 'https://gw.exemplo.com', chave: 'k' }, { ler });
    expect(d).toMatchObject({ autenticacao: 'x-api-key', formato: 'anthropic', caminhoModelos: '/v1/models', caminhoGeracao: '/v1/messages' });
    expect(d.modelos[0]).toMatchObject({ id: 'claude-x', nome: 'Claude X', protocolo: 'anthropic' });
  });

  it('lista Anthropic com mais páginas pede uma página de até 1000', async () => {
    const { ler, chamadas } = lerFalso(p => p.caminhoModelos.includes('limit=')
      ? { ...LISTA_ANTHROPIC, data: [...LISTA_ANTHROPIC.data, { type: 'model', id: 'claude-y' }] }
      : { ...LISTA_ANTHROPIC, has_more: true });
    const d = await descobrirEndpoint({ baseUrl: 'https://gw.exemplo.com/v1', chave: 'k' }, { ler });
    expect(chamadas).toEqual(['bearer /models', 'bearer /models?limit=1000']);
    expect(d.modelos.map(m => m.id).sort()).toEqual(['claude-x', 'claude-y']);
  });

  it('chave recusada em tudo vira 401', async () => {
    const { ler } = lerFalso(() => new Error(MENSAGEM_CHAVE_RECUSADA));
    const erro = await descobrirEndpoint({ baseUrl: 'https://gw.exemplo.com', chave: 'k' }, { ler }).catch(e => e);
    expect(erro).toBeInstanceOf(ErroHttp);
    expect(erro.status).toBe(401);
  });

  it('nada achado vira 502 citando os dois endereços', async () => {
    const { ler } = lerFalso(() => ({ object: 'list', data: [] }));
    const erro = await descobrirEndpoint({ baseUrl: 'https://gw.exemplo.com', chave: '' }, { ler }).catch(e => e);
    expect(erro.status).toBe(502);
    expect(erro.message).toContain('https://gw.exemplo.com/models');
    expect(erro.message).toContain('https://gw.exemplo.com/v1/models');
  });

  it('sem chave tenta só sem autenticação', async () => {
    const { ler, chamadas } = lerFalso(() => LISTA_OPENAI);
    const d = await descobrirEndpoint({ baseUrl: 'http://127.0.0.1:8085/v1', chave: '  ' }, { ler });
    expect(d.autenticacao).toBe('nenhuma');
    expect(d.semCriptografia).toBe(false);
    expect(chamadas).toEqual(['nenhuma /models']);
  });

  it('http remoto avisa que vai sem criptografia', async () => {
    const { ler } = lerFalso(() => LISTA_OPENAI);
    const d = await descobrirEndpoint({ baseUrl: 'http://198.51.100.20:8080/v1', chave: 'k' }, { ler });
    expect(d.semCriptografia).toBe(true);
  });

  it('endereço bloqueado vira 400 sem nenhum GET', async () => {
    const { ler, chamadas } = lerFalso(() => LISTA_OPENAI);
    await expect(descobrirEndpoint({ baseUrl: 'http://169.254.169.254/v1', chave: 'k' }, { ler })).rejects.toMatchObject({ status: 400 });
    expect(chamadas).toEqual([]);
  });
});

describe('conectar endpoint próprio', () => {
  let pasta: string;
  beforeEach(() => { pasta = mkdtempSync(join(tmpdir(), 'endpoint-chess-')); configurarPastaDados(pasta); });
  afterEach(() => { configurarPastaDados(null); rmSync(pasta, { recursive: true, force: true }); });

  const { ler } = lerFalso(() => LISTA_OPENAI);
  const personalizados = () => lerBanco().provedores.filter(p => p.tipo === 'personalizado');

  it('grava personalizado com os marcados e o primeiro como padrão, sem devolver a chave', async () => {
    const { provedor } = await conectarEndpointProprio({ nome: 'Meu gateway', baseUrl: 'https://gw.exemplo.com/v1', chave: 'sk-segredo-1234', liberados: ['modelo-b'] }, { ler });
    expect(JSON.stringify(provedor)).not.toContain('sk-segredo');
    expect(provedor).toMatchObject({ nome: 'Meu gateway', tipo: 'personalizado', chaveMascarada: '••••1234' });
    expect(provedor.modelos.find(m => m.id === 'modelo-b')).toMatchObject({ liberado: true, padrao: true });
    expect(provedor.modelos.find(m => m.id === 'modelo-a')).toMatchObject({ liberado: false, padrao: false });
    expect(personalizados()).toHaveLength(1);
  });

  it('mesmo endereço atualiza em vez de duplicar; outro endereço cria outro', async () => {
    const primeiro = await conectarEndpointProprio({ baseUrl: 'https://gw.exemplo.com/v1', chave: 'k1', liberados: ['modelo-a'] }, { ler });
    const segundo = await conectarEndpointProprio({ baseUrl: 'https://gw.exemplo.com/v1/', chave: 'k2', liberados: ['modelo-b'] }, { ler });
    expect(segundo.provedor.id).toBe(primeiro.provedor.id);
    expect(segundo.provedor.nome).toBe('gw.exemplo.com');
    await conectarEndpointProprio({ baseUrl: 'https://outro.exemplo.com/v1', chave: 'k3', liberados: ['modelo-a'] }, { ler });
    expect(personalizados()).toHaveLength(2);
  });

  it('nenhum marcado ou marcado fora da lista vira 400 e nada é gravado', async () => {
    await expect(conectarEndpointProprio({ baseUrl: 'https://gw.exemplo.com/v1', chave: 'k', liberados: [] }, { ler })).rejects.toMatchObject({ status: 400 });
    await expect(conectarEndpointProprio({ baseUrl: 'https://gw.exemplo.com/v1', chave: 'k', liberados: ['modelo-a', 'sumiu'] }, { ler })).rejects.toMatchObject({ status: 400 });
    expect(personalizados()).toHaveLength(0);
  });
});

describe('rotas do endpoint próprio', () => {
  it('validam o corpo e recusam endereço bloqueado', async () => {
    const invalido = await request(app).post('/api/administracao/endpoint-proprio/descobrir').send({ baseUrl: 42 });
    expect(invalido.status).toBe(400);
    const bloqueado = await request(app).post('/api/administracao/endpoint-proprio/descobrir').send({ baseUrl: 'http://169.254.169.254/v1', chave: '' });
    expect(bloqueado.status).toBe(400);
    expect(bloqueado.body.mensagem).toMatch(/bloqueado/);
  });
});
