import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { conectarComChave, desconectarProvedor, PROVEDORES_CONECTAVEIS, provedorConectavel } from '../server/conectar';
import { app } from '../server/index';
import { ErroHttp } from '../server/limite';
import { buscarModelos, cabecalhos, inferir, montarPedidoGeracao, normalizarModelos } from '../server/providers';
import { configurarPastaDados, lerBanco, pastaDados, salvarBanco, type ProvedorInterno } from '../server/store';
import type { ModeloAdministrativo, TipoProvedor } from '../src/types';

// Variáveis que mudam os endereços iniciais em store.ts; um .env local não pode alterar o resultado.
const VARIAVEIS_DE_ENDERECO = [
  'MINIMAX_OPENAI_BASE_URL',
  'MINIMAX_ANTHROPIC_BASE_URL',
  'STEPFUN_BASE_URL',
  'OPENCODE_ZEN_BASE_URL',
  'OPENCODE_GO_BASE_URL',
  'LLAMACPP_BASE_URL'
];

describe('catálogo de provedores conectáveis', () => {
  const guardadas: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const nome of VARIAVEIS_DE_ENDERECO) {
      guardadas[nome] = process.env[nome];
      delete process.env[nome];
    }
  });

  afterEach(() => {
    for (const nome of VARIAVEIS_DE_ENDERECO) {
      if (guardadas[nome] === undefined) delete process.env[nome];
      else process.env[nome] = guardadas[nome];
    }
  });

  it('catálogo tem os 4 tipos novos com endereços fixos', () => {
    const openrouter = provedorConectavel('openrouter');
    expect(openrouter?.baseUrl).toBe('https://openrouter.ai/api/v1');

    const openai = provedorConectavel('openai');
    expect(openai?.baseUrl).toBe('https://api.openai.com/v1');

    const anthropic = provedorConectavel('anthropic');
    expect(anthropic).toMatchObject({
      baseUrl: 'https://api.anthropic.com',
      autenticacao: 'x-api-key',
      caminhoModelos: '/v1/models',
      caminhoGeracao: '/v1/messages'
    });

    const google = provedorConectavel('google');
    expect(google).toMatchObject({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      autenticacao: 'bearer'
    });
  });

  it('só llamacpp tem enderecoEditavel=true', () => {
    const editaveis = PROVEDORES_CONECTAVEIS.filter(p => p.enderecoEditavel).map(p => p.tipo);
    expect(editaveis).toEqual(['llamacpp']);
  });

  it('cada tipo aparece uma vez, com link de chave e sem o tipo personalizado', () => {
    const tipos = PROVEDORES_CONECTAVEIS.map(p => p.tipo);
    expect(new Set(tipos).size).toBe(tipos.length);
    expect(provedorConectavel('personalizado')).toBeUndefined();
    for (const p of PROVEDORES_CONECTAVEIS) {
      expect(p.nome.length).toBeGreaterThan(0);
      expect(p.ondePegarChave).toMatch(/^https:\/\//);
    }
  });

  it('inferir escolhe o protocolo de cada tipo novo', () => {
    expect(inferir('anthropic', 'claude-x')).toBe('anthropic');
    expect(inferir('openai', 'gpt-x')).toBe('openai-chat');
    expect(inferir('openrouter', 'anthropic/claude')).toBe('openai-chat');
    expect(inferir('google', 'gemini-x')).toBe('openai-chat');
  });

  it('presets atuais (minimax-*, stepfun, opencode-*) seguem no catálogo com os mesmos endereços de store.ts iniciais()', () => {
    const esperados: Array<[TipoProvedor, string, string, string, string]> = [
      ['minimax-openai', 'https://api.minimax.io/v1', 'bearer', '/models', '/chat/completions'],
      ['minimax-anthropic', 'https://api.minimax.io/anthropic', 'x-api-key', '/v1/models', '/v1/messages'],
      ['stepfun', 'https://api.stepfun.ai/step_plan/v1', 'bearer', '/models', '/chat/completions'],
      ['opencode-zen', 'https://opencode.ai/zen/v1', 'bearer', '/models', '/chat/completions'],
      ['opencode-go', 'https://opencode.ai/zen/go/v1', 'bearer', '/models', '/chat/completions'],
      ['llamacpp', 'http://127.0.0.1:8085/v1', 'nenhuma', '/models', '/chat/completions']
    ];
    const armazenamento = readFileSync(resolve(process.cwd(), 'server/store.ts'), 'utf8');
    for (const [tipo, baseUrl, autenticacao, caminhoModelos, caminhoGeracao] of esperados) {
      expect(provedorConectavel(tipo), tipo).toMatchObject({ baseUrl, autenticacao, caminhoModelos, caminhoGeracao });
      // Mesmo literal usado como padrão em iniciais(): se um mudar sem o outro, o teste acusa.
      expect(armazenamento, tipo).toContain(`'${baseUrl}'`);
    }
  });
});

// ---------------------------------------------------------------------------
// Conectar por chave colada e desconectar
// ---------------------------------------------------------------------------

type Buscar = typeof buscarModelos;

/** Falso de buscarModelos: usa o provedor recebido (com os modelos antigos) como a descoberta de verdade faz. */
function buscaComModelos(...ids: string[]): Buscar {
  return async provedor => ({
    modelos: normalizarModelos({ data: ids.map(id => ({ id })) }, provedor),
    usouFallback: false
  });
}

function buscaQueFalha(mensagem: string): Buscar {
  return async () => {
    throw new Error(mensagem);
  };
}

const CHAVE_RECUSADA = 'A chave de acesso foi recusada.';

function achar(tipo: TipoProvedor): ProvedorInterno | undefined {
  return lerBanco().provedores.find(p => p.tipo === tipo);
}

function modeloDe(provedor: ProvedorInterno | undefined, id: string): ModeloAdministrativo | undefined {
  return provedor?.modelos.find(m => m.id === id);
}

describe('conectar e desconectar provedor', () => {
  let pasta: string;
  const variaveis = ['TOKEN_ADMINISTRATIVO', 'ADMINISTRACAO_REMOTA', ...VARIAVEIS_DE_ENDERECO];
  const guardadas: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const nome of variaveis) {
      guardadas[nome] = process.env[nome];
      delete process.env[nome];
    }
    pasta = mkdtempSync(join(tmpdir(), 'conectar-chess-'));
    configurarPastaDados(pasta);
  });

  afterEach(() => {
    configurarPastaDados(null);
    rmSync(pasta, { recursive: true, force: true });
    for (const nome of variaveis) {
      if (guardadas[nome] === undefined) delete process.env[nome];
      else process.env[nome] = guardadas[nome];
    }
  });

  it('gancho de pasta: grava só na pasta temporária e volta ao padrão com null', () => {
    expect(pastaDados()).toBe(resolve(pasta));
    lerBanco();
    expect(readFileSync(join(pasta, 'configuracao.enc'), 'utf8').length).toBeGreaterThan(0);
    configurarPastaDados(null);
    expect(pastaDados()).toBe(resolve(process.cwd(), '.dados-locais'));
    configurarPastaDados(pasta);
  });

  it('chave com espaços nas pontas é aceita sem os espaços', async () => {
    let recebida: string | undefined;
    const buscar: Buscar = async (provedor, permitirFallback) => {
      recebida = provedor.chave;
      return buscaComModelos('m1')(provedor, permitirFallback);
    };
    await conectarComChave({ tipo: 'openrouter', chave: '  sk-abc \n' }, { buscar });
    expect(recebida).toBe('sk-abc');
    expect(achar('openrouter')?.chave).toBe('sk-abc');
  });

  it.each([
    ['quebra de linha no meio', 'sk-abc\nsk-def'],
    ['retorno de carro no meio', 'sk-abc\rsk-def'],
    ['espaço no meio', 'sk-abc sk-def'],
    ['caractere fora do ASCII visível', 'sk-abç'],
    ['só espaços', '   ']
  ])('chave com %s é recusada com 400 e nada é gravado', async (_nome, chave) => {
    const antes = JSON.stringify(lerBanco());
    const erro = await conectarComChave({ tipo: 'openrouter', chave }, { buscar: buscaComModelos('m1') }).catch(e => e);
    expect(erro).toBeInstanceOf(ErroHttp);
    expect(erro.status).toBe(400);
    expect(JSON.stringify(lerBanco())).toBe(antes);
  });

  it('401 do provedor → ErroHttp 401 "chave recusada" e banco inalterado', async () => {
    const antes = JSON.stringify(lerBanco());
    const arquivoAntes = readFileSync(join(pasta, 'configuracao.enc'), 'utf8');
    const erro = await conectarComChave({ tipo: 'openrouter', chave: 'sk-abc' }, { buscar: buscaQueFalha(CHAVE_RECUSADA) }).catch(e => e);
    expect(erro).toBeInstanceOf(ErroHttp);
    expect(erro.status).toBe(401);
    expect(erro.message).toMatch(/chave recusada/i);
    expect(JSON.stringify(lerBanco())).toBe(antes);
    expect(readFileSync(join(pasta, 'configuracao.enc'), 'utf8')).toBe(arquivoAntes);
    expect(achar('openrouter')).toBeUndefined();
  });

  it('erro de rede → grava e devolve aviso "não deu para conferir"', async () => {
    const resposta = await conectarComChave(
      { tipo: 'openrouter', chave: 'sk-abc' },
      { buscar: buscaQueFalha('Não foi possível acessar o provedor.') }
    );
    expect(resposta.aviso).toMatch(/não deu para conferir/i);
    expect(resposta.provedor.ativo).toBe(true);
    expect(resposta.provedor.chaveConfigurada).toBe(true);
    expect(achar('openrouter')?.chave).toBe('sk-abc');
    expect(JSON.stringify(resposta)).not.toContain('sk-abc');
  });

  it('erro de rede na primeira conexão (0 modelos): o aviso manda buscar os modelos na Administração ou conectar de novo', async () => {
    const resposta = await conectarComChave(
      { tipo: 'openrouter', chave: 'sk-abc' },
      { buscar: buscaQueFalha('Não foi possível acessar o provedor.') }
    );
    expect(resposta.provedor.modelos).toHaveLength(0);
    expect(resposta.aviso).toBe(
      'Não deu para conferir a chave agora, e a lista de modelos não veio. Abra a Administração e clique em "Buscar modelos", ou tente conectar de novo.'
    );
    expect(resposta.aviso).not.toMatch(/primeira jogada/);
  });

  it('erro de rede ao reconectar, com modelos já guardados: o aviso diz que a chave será testada na primeira jogada', async () => {
    await conectarComChave({ tipo: 'openrouter', chave: 'sk-antiga' }, { buscar: buscaComModelos('m1', 'm2') });
    const resposta = await conectarComChave(
      { tipo: 'openrouter', chave: 'sk-nova' },
      { buscar: buscaQueFalha('Não foi possível acessar o provedor.') }
    );
    expect(resposta.provedor.modelos.length).toBeGreaterThan(0);
    expect(resposta.aviso).toBe('Não deu para conferir a chave agora; ela será testada na primeira jogada.');
  });

  it('sucesso → provedor ativo, chave gravada, modelos descobertos, resposta sem o campo chave', async () => {
    const resposta = await conectarComChave({ tipo: 'openrouter', chave: 'sk-abc' }, { buscar: buscaComModelos('m1', 'm2') });
    expect(resposta.aviso).toBeUndefined();
    expect(resposta.provedor).toMatchObject({
      tipo: 'openrouter',
      nome: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      autenticacao: 'bearer',
      caminhoModelos: '/models',
      caminhoGeracao: '/chat/completions',
      ativo: true,
      chaveConfigurada: true
    });
    expect(resposta.provedor.modelos.map(m => m.id)).toEqual(['m1', 'm2']);
    expect(Object.values(resposta.provedor)).not.toContain('sk-abc');
    expect(JSON.stringify(resposta)).not.toContain('sk-abc');
    expect(achar('openrouter')?.chave).toBe('sk-abc');
    expect(achar('openrouter')?.modelos.map(m => m.id)).toEqual(['m1', 'm2']);
  });

  it('valida sem catálogo de reserva: passa permitirFallback=false a buscarModelos', async () => {
    let permitiu: boolean | undefined;
    const buscar: Buscar = async (provedor, permitirFallback) => {
      permitiu = permitirFallback;
      return buscaComModelos('m1')(provedor, false);
    };
    await conectarComChave({ tipo: 'stepfun', chave: 'sk-abc' }, { buscar });
    expect(permitiu).toBe(false);
  });

  it('reconectar troca a chave e preserva liberado/padrao que o dono mudou à mão', async () => {
    const primeira = await conectarComChave({ tipo: 'openrouter', chave: 'sk-antiga-1111' }, { buscar: buscaComModelos('m1', 'm2', 'm3') });

    // O dono mexe à mão: liga m1 (padrão) e m2; m3 fica desligado. (A primeira conexão já liberou os 3 primeiros, sem sugeridos nem preço.)
    const banco = lerBanco();
    const registro = banco.provedores.find(p => p.id === primeira.provedor.id);
    for (const m of registro?.modelos ?? []) {
      m.liberado = m.id === 'm1' || m.id === 'm2';
      m.padrao = m.id === 'm1';
    }
    salvarBanco(banco);

    const segunda = await conectarComChave({ tipo: 'openrouter', chave: 'sk-nova-2222' }, { buscar: buscaComModelos('m1', 'm2', 'm3', 'm4') });

    expect(segunda.provedor.id).toBe(primeira.provedor.id);
    expect(lerBanco().provedores.filter(p => p.tipo === 'openrouter')).toHaveLength(1);
    const depois = achar('openrouter');
    expect(depois?.chave).toBe('sk-nova-2222');
    expect(modeloDe(depois, 'm1')).toMatchObject({ liberado: true, padrao: true });
    expect(modeloDe(depois, 'm2')).toMatchObject({ liberado: true, padrao: false });
    expect(modeloDe(depois, 'm3')).toMatchObject({ liberado: false, padrao: false });
    expect(modeloDe(depois, 'm4')).toMatchObject({ liberado: false, padrao: false });
  });

  it('reconectar um tipo que já veio de fábrica reaproveita o registro (mesmo id)', async () => {
    expect(achar('stepfun')?.id).toBe('stepfun');
    const resposta = await conectarComChave({ tipo: 'stepfun', chave: 'sk-abc' }, { buscar: buscaComModelos('step-3.5-flash') });
    expect(resposta.provedor.id).toBe('stepfun');
    expect(lerBanco().provedores.filter(p => p.tipo === 'stepfun')).toHaveLength(1);
  });

  it('duas chamadas concorrentes do mesmo tipo novo (duplo envio) gravam um único registro', async () => {
    let liberar!: () => void;
    const porta = new Promise<void>(resolver => { liberar = resolver; });
    let iniciadas = 0;
    const buscar: Buscar = async (provedor, permitirFallback) => {
      iniciadas += 1;
      await porta;
      return buscaComModelos('m1')(provedor, permitirFallback);
    };

    const a = conectarComChave({ tipo: 'openrouter', chave: 'sk-abc' }, { buscar });
    const b = conectarComChave({ tipo: 'openrouter', chave: 'sk-abc' }, { buscar });
    // As duas já decidiram o id (nenhum registro do tipo existia) e esperam a validação.
    expect(iniciadas).toBe(2);
    liberar();
    const [ra, rb] = await Promise.all([a, b]);

    const registros = lerBanco().provedores.filter(p => p.tipo === 'openrouter');
    expect(registros).toHaveLength(1);
    expect(ra.provedor.id).toBe(registros[0].id);
    expect(rb.provedor.id).toBe(registros[0].id);
    expect(registros[0].chave).toBe('sk-abc');
  });

  it('duplo envio com chaves diferentes também termina com um registro só (vale a última gravada)', async () => {
    let liberar!: () => void;
    const porta = new Promise<void>(resolver => { liberar = resolver; });
    const buscar: Buscar = async (provedor, permitirFallback) => {
      await porta;
      return buscaComModelos('m1')(provedor, permitirFallback);
    };
    const a = conectarComChave({ tipo: 'openai', chave: 'sk-primeira' }, { buscar });
    const b = conectarComChave({ tipo: 'openai', chave: 'sk-segunda' }, { buscar });
    liberar();
    await Promise.all([a, b]);
    const registros = lerBanco().provedores.filter(p => p.tipo === 'openai');
    expect(registros).toHaveLength(1);
    expect(['sk-primeira', 'sk-segunda']).toContain(registros[0].chave);
  });

  it('reconectar com chave recusada mantém a chave e o estado antigos', async () => {
    await conectarComChave({ tipo: 'openrouter', chave: 'sk-antiga-1111' }, { buscar: buscaComModelos('m1') });
    const antes = JSON.stringify(lerBanco());
    const erro = await conectarComChave({ tipo: 'openrouter', chave: 'sk-nova-2222' }, { buscar: buscaQueFalha(CHAVE_RECUSADA) }).catch(e => e);
    expect(erro.status).toBe(401);
    expect(JSON.stringify(lerBanco())).toBe(antes);
    expect(achar('openrouter')?.chave).toBe('sk-antiga-1111');
  });

  it('llamacpp com baseUrl http://10.0.0.5:8085/v1 → 400; com http://127.0.0.1:8085/v1 → ok', async () => {
    const buscar = buscaComModelos('local');
    const remoto = await conectarComChave({ tipo: 'llamacpp', chave: '', baseUrl: 'http://10.0.0.5:8085/v1' }, { buscar }).catch(e => e);
    expect(remoto).toBeInstanceOf(ErroHttp);
    expect(remoto.status).toBe(400);
    expect(achar('llamacpp')?.baseUrl).toBe('http://127.0.0.1:8085/v1');

    const local = await conectarComChave({ tipo: 'llamacpp', chave: '', baseUrl: 'http://127.0.0.1:8085/v1' }, { buscar });
    expect(local.provedor).toMatchObject({ baseUrl: 'http://127.0.0.1:8085/v1', autenticacao: 'nenhuma', ativo: true });
    expect(achar('llamacpp')?.modelos.map(m => m.id)).toEqual(['local']);
  });

  it.each([
    ['localhost', 'http://localhost:9000/v1', 'http://localhost:9000/v1'],
    ['IPv6 loopback', 'http://[::1]:9000/v1/', 'http://[::1]:9000/v1'],
    ['com espaços e barra no fim', '  http://127.0.0.1:8085/v1/  ', 'http://127.0.0.1:8085/v1']
  ])('llamacpp aceita endereço loopback: %s', async (_nome, informado, salvo) => {
    const resposta = await conectarComChave({ tipo: 'llamacpp', chave: '', baseUrl: informado }, { buscar: buscaComModelos('local') });
    expect(resposta.provedor.baseUrl).toBe(salvo);
  });

  it.each([
    ['host que só começa como loopback', 'http://127.0.0.1.exemplo.com/v1'],
    ['credencial que disfarça o host', 'http://127.0.0.1@10.0.0.5/v1'],
    ['usuário e senha no endereço', 'http://usuario:senha@127.0.0.1:8085/v1'],
    ['protocolo de arquivo', 'file:///etc/passwd'],
    ['texto que não é endereço', 'isto não é um endereço'],
    ['https remoto', 'https://api.exemplo.com/v1']
  ])('llamacpp recusa %s com 400', async (_nome, baseUrl) => {
    const erro = await conectarComChave({ tipo: 'llamacpp', chave: '', baseUrl }, { buscar: buscaComModelos('local') }).catch(e => e);
    expect(erro).toBeInstanceOf(ErroHttp);
    expect(erro.status).toBe(400);
  });

  it('llamacpp: com chave usa bearer; sem chave usa nenhuma', async () => {
    const buscar = buscaComModelos('local');
    const com = await conectarComChave({ tipo: 'llamacpp', chave: 'segredo-local' }, { buscar });
    expect(com.provedor.autenticacao).toBe('bearer');
    expect(achar('llamacpp')?.chave).toBe('segredo-local');
    const sem = await conectarComChave({ tipo: 'llamacpp', chave: '' }, { buscar });
    expect(sem.provedor.autenticacao).toBe('nenhuma');
    expect(achar('llamacpp')?.chave).toBeUndefined();
  });

  it('llamacpp reconectado sem endereço mantém o endereço loopback que o dono já tinha', async () => {
    const buscar = buscaComModelos('local');
    await conectarComChave({ tipo: 'llamacpp', chave: '', baseUrl: 'http://127.0.0.1:11434/v1' }, { buscar });
    const resposta = await conectarComChave({ tipo: 'llamacpp', chave: '' }, { buscar });
    expect(resposta.provedor.baseUrl).toBe('http://127.0.0.1:11434/v1');
  });

  it('baseUrl em provedor de endereço fixo → 400 (a chave só vai para o endereço do catálogo)', async () => {
    const erro = await conectarComChave(
      { tipo: 'openrouter', chave: 'sk-abc', baseUrl: 'https://outro.exemplo.com/v1' },
      { buscar: buscaComModelos('m1') }
    ).catch(e => e);
    expect(erro).toBeInstanceOf(ErroHttp);
    expect(erro.status).toBe(400);
    expect(achar('openrouter')).toBeUndefined();
  });

  it('chave vazia em provedor que exige chave → 400', async () => {
    const erro = await conectarComChave({ tipo: 'openai', chave: '' }, { buscar: buscaComModelos('m1') }).catch(e => e);
    expect(erro).toBeInstanceOf(ErroHttp);
    expect(erro.status).toBe(400);
  });

  it.each(['personalizado', 'nao-existe'])('tipo fora do catálogo (%s) → 400', async tipo => {
    const erro = await conectarComChave({ tipo: tipo as TipoProvedor, chave: 'sk-abc' }, { buscar: buscaComModelos('m1') }).catch(e => e);
    expect(erro).toBeInstanceOf(ErroHttp);
    expect(erro.status).toBe(400);
  });

  it('desconectarProvedor apaga chave, ativo=false, mantém a lista de modelos', async () => {
    const conectado = await conectarComChave({ tipo: 'openrouter', chave: 'sk-abc' }, { buscar: buscaComModelos('m1', 'm2') });
    const banco = lerBanco();
    const m1 = banco.provedores.find(p => p.id === conectado.provedor.id)?.modelos.find(m => m.id === 'm1');
    if (m1) { m1.liberado = true; m1.padrao = true; }
    salvarBanco(banco);

    const resposta = desconectarProvedor(conectado.provedor.id);
    expect(resposta).toMatchObject({ id: conectado.provedor.id, ativo: false, chaveConfigurada: false });
    expect(resposta.chaveMascarada).toBeUndefined();
    expect(JSON.stringify(resposta)).not.toContain('sk-abc');

    const salvo = achar('openrouter');
    expect(salvo?.chave).toBeUndefined();
    expect(salvo?.ativo).toBe(false);
    expect(salvo?.modelos.map(m => m.id)).toEqual(['m1', 'm2']);
    expect(modeloDe(salvo, 'm1')).toMatchObject({ liberado: true, padrao: true });
  });

  it('reconectar depois de desconectar volta a ativar e mantém as escolhas do dono', async () => {
    const conectado = await conectarComChave({ tipo: 'openrouter', chave: 'sk-antiga-1111' }, { buscar: buscaComModelos('m1', 'm2') });
    const banco = lerBanco();
    const m2 = banco.provedores.find(p => p.id === conectado.provedor.id)?.modelos.find(m => m.id === 'm2');
    if (m2) m2.liberado = true;
    salvarBanco(banco);
    desconectarProvedor(conectado.provedor.id);

    const deNovo = await conectarComChave({ tipo: 'openrouter', chave: 'sk-nova-2222' }, { buscar: buscaComModelos('m1', 'm2') });
    expect(deNovo.provedor).toMatchObject({ id: conectado.provedor.id, ativo: true, chaveConfigurada: true });
    expect(modeloDe(achar('openrouter'), 'm2')?.liberado).toBe(true);
  });

  it('desconectarProvedor de id inexistente → ErroHttp 404', () => {
    let erro: unknown;
    try { desconectarProvedor('nao-existe'); } catch (e) { erro = e; }
    expect(erro).toBeInstanceOf(ErroHttp);
    expect((erro as ErroHttp).status).toBe(404);
  });

  it('POST /api/administracao/conectar vindo de proxy sem token → 403', async () => {
    const r = await request(app)
      .post('/api/administracao/conectar')
      .set('X-Forwarded-For', '203.0.113.9')
      .send({ tipo: 'openrouter', chave: 'sk-abc' });
    expect(r.status).toBe(403);
    expect(achar('openrouter')).toBeUndefined();
  });

  it('DELETE /api/administracao/provedores/:id/chave vindo de proxy sem token → 403', async () => {
    const r = await request(app).delete('/api/administracao/provedores/stepfun/chave').set('X-Forwarded-For', '203.0.113.9');
    expect(r.status).toBe(403);
  });

  it('DELETE …/chave de provedor inexistente → 404', async () => {
    const r = await request(app).delete('/api/administracao/provedores/nao-existe/chave');
    expect(r.status).toBe(404);
    expect(r.body.mensagem).toMatch(/não encontrado/i);
  });

  it('DELETE …/chave de provedor existente → 200, sem chave e inativo', async () => {
    const conectado = await conectarComChave({ tipo: 'openrouter', chave: 'sk-abc' }, { buscar: buscaComModelos('m1') });
    const r = await request(app).delete(`/api/administracao/provedores/${conectado.provedor.id}/chave`);
    expect(r.status).toBe(200);
    expect(r.body.provedor).toMatchObject({ id: conectado.provedor.id, ativo: false, chaveConfigurada: false });
    expect(JSON.stringify(r.body)).not.toContain('sk-abc');
    expect(achar('openrouter')?.chave).toBeUndefined();
  });

  it('POST /api/administracao/conectar com tipo fora do catálogo → 400 (sem tocar na rede)', async () => {
    const r = await request(app).post('/api/administracao/conectar').send({ tipo: 'personalizado', chave: 'sk-abc' });
    expect(r.status).toBe(400);
    expect(r.body.mensagem).toMatch(/tipo/i);
  });

  it('POST /api/administracao/conectar com corpo inválido → 400', async () => {
    const r = await request(app).post('/api/administracao/conectar').send({ chave: 'sk-abc' });
    expect(r.status).toBe(400);
  });
});

describe('cabeçalhos e pedido de geração por tipo', () => {
  function provedor(tipo: TipoProvedor, autenticacao: ProvedorInterno['autenticacao'], chave = 'sk-abc'): ProvedorInterno {
    const base = provedorConectavel(tipo);
    return {
      id: `teste-${tipo}`,
      nome: tipo,
      tipo,
      baseUrl: base?.baseUrl ?? 'https://exemplo.com',
      ativo: true,
      autenticacao,
      caminhoModelos: base?.caminhoModelos ?? '/models',
      caminhoGeracao: base?.caminhoGeracao ?? '/chat/completions',
      tempoLimiteMs: 30000,
      modelos: [],
      chave
    };
  }

  const modeloChat = (id: string): ModeloAdministrativo => ({
    id, nome: id, protocolo: 'openai-chat', liberado: true, disponivel: true, manual: false, padrao: false
  });

  it('cabecalhos de provedor anthropic inclui anthropic-version e a chave em X-Api-Key', () => {
    const h = cabecalhos(provedor('anthropic', 'x-api-key'));
    expect(h['anthropic-version']).toBe('2023-06-01');
    expect(h['X-Api-Key']).toBe('sk-abc');
  });

  it('cabecalhos de minimax-anthropic também manda anthropic-version; os de formato OpenAI não', () => {
    expect(cabecalhos(provedor('minimax-anthropic', 'x-api-key'))['anthropic-version']).toBe('2023-06-01');
    expect(cabecalhos(provedor('openrouter', 'bearer'))['anthropic-version']).toBeUndefined();
    expect(cabecalhos(provedor('openai', 'bearer')).Authorization).toBe('Bearer sk-abc');
  });

  // Doc oficial da OpenAI (conferida em 2026-12-05):
  // - https://developers.openai.com/api/reference/resources/chat (Create chat completion): "max_tokens" está obsoleto em favor de
  //   "max_completion_tokens" e "não é compatível com os modelos da série o";
  // - https://developers.openai.com/api/docs/guides/latest-model: para gpt-6.2-astra e gpt-6.2-sol no Chat Completions, omitir
  //   temperature, top_p, logprobs e top_logprobs.
  // Desde a Tarefa 9 o teto desses modelos é 25000 (reserva recomendada na doc de raciocínio; regras em tests/parametros-modelo.test.ts).
  it('pedido de geração do tipo openai usa o campo conferido na doc', () => {
    const { corpo } = montarPedidoGeracao(provedor('openai', 'bearer'), modeloChat('gpt-6.2-astra'), 'sistema', 'usuário', 1);
    expect(corpo.max_completion_tokens).toBe(25_000);
    expect('max_tokens' in corpo).toBe(false);
    expect('temperature' in corpo).toBe(false);
    expect(corpo.response_format).toEqual({ type: 'json_object' });
    expect(corpo.model).toBe('gpt-6.2-astra');
  });

  it('pedido do tipo openai com outro modelo: max_completion_tokens e temperature continuam', () => {
    const { corpo } = montarPedidoGeracao(provedor('openai', 'bearer'), modeloChat('gpt-6.1-terra'), 's', 'u', 2);
    expect(corpo.max_completion_tokens).toBe(1024);
    expect('max_tokens' in corpo).toBe(false);
    expect(corpo.temperature).toBe(0);
  });

  it('outros tipos seguem como antes (max_tokens e temperature)', () => {
    const { corpo } = montarPedidoGeracao(provedor('openrouter', 'bearer'), modeloChat('algum/modelo'), 's', 'u', 1);
    expect(corpo.max_tokens).toBe(1024);
    expect(corpo.temperature).toBe(0.05);
    expect('max_completion_tokens' in corpo).toBe(false);
  });
});
