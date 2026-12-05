import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../server/index';
import { atualizarPrecos } from '../server/precos';
import { configurarPastaDados, lerBanco, salvarBanco, type ProvedorInterno } from '../server/store';
import type { ModeloAdministrativo, TipoProvedor } from '../src/types';

// /api/jogo/modelos renova os preços em segundo plano; aqui essa atualização nunca sai para a rede nem grava em disco.
vi.mock('../server/precos', async importOriginal => {
  const real = await importOriginal<typeof import('../server/precos')>();
  return { ...real, atualizarPrecos: vi.fn(() => Promise.resolve()) };
});

const CAMINHO = '/api/configuracao/estado';
const CAMPOS = ['https', 'limiteJogadasModeloMinuto', 'servidorLocal', 'temModeloUtilizavel', 'tokenAdministrativoDefinido'];
const CHAVE_SECRETA = 'sk-segredo-estado-123';
const ENDERECO_SECRETO = 'https://interno.exemplo.test/v1';
const TOKEN_SECRETO = 'senha-administrativa-estado';

interface Estado {
  temModeloUtilizavel: boolean;
  servidorLocal: boolean;
  tokenAdministrativoDefinido: boolean;
  https: boolean;
  limiteJogadasModeloMinuto: number;
}

function modelo(id: string, extra: Partial<ModeloAdministrativo> = {}): ModeloAdministrativo {
  return { id, nome: id, protocolo: 'openai-chat', liberado: false, disponivel: true, manual: false, padrao: false, ...extra };
}

function provedorDe(tipo: TipoProvedor, extra: Partial<ProvedorInterno> = {}): ProvedorInterno {
  return {
    id: `p-${tipo}`, nome: tipo, tipo, baseUrl: ENDERECO_SECRETO, ativo: true, autenticacao: 'bearer',
    caminhoModelos: '/models', caminhoGeracao: '/chat/completions', tempoLimiteMs: 30_000, modelos: [], ...extra
  };
}

function gravarProvedores(...provedores: ProvedorInterno[]): void {
  const banco = lerBanco();
  banco.provedores = provedores;
  salvarBanco(banco);
}

describe('GET /api/configuracao/estado', () => {
  let pasta: string;

  beforeEach(() => {
    pasta = mkdtempSync(join(tmpdir(), 'estado-chess-'));
    configurarPastaDados(pasta);
    vi.mocked(atualizarPrecos).mockClear();
    // Um .env do dono não pode mudar o resultado: cada teste parte de um ambiente sem as variáveis desta rota.
    vi.stubEnv('TOKEN_ADMINISTRATIVO', undefined);
    vi.stubEnv('CONFIAR_PROXY', undefined);
    vi.stubEnv('LIMITE_JOGADAS_MODELO_MINUTO', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    configurarPastaDados(null);
    rmSync(pasta, { recursive: true, force: true });
  });

  /**
   * `CONFIAR_PROXY` e o limite de jogadas são lidos quando o servidor sobe: para mudá-los, sobe-se uma cópia nova do app.
   * A cópia nova tem o próprio `store`, então ele também aponta para a pasta temporária e nunca toca nos dados do dono.
   */
  async function appNovo(ambiente: Record<string, string>): Promise<typeof app> {
    vi.resetModules();
    for (const [nome, valor] of Object.entries(ambiente)) vi.stubEnv(nome, valor);
    const loja = await import('../server/store');
    loja.configurarPastaDados(pasta);
    return (await import('../server/index')).app;
  }

  async function estadoDe(servidor: typeof app = app, cabecalhos: Record<string, string> = {}): Promise<Estado> {
    const resposta = await request(servidor).get(CAMINHO).set(cabecalhos);
    expect(resposta.status).toBe(200);
    return resposta.body as Estado;
  }

  describe('temModeloUtilizavel', () => {
    it('banco recém-criado, sem nenhum modelo liberado: false', async () => {
      expect((await estadoDe()).temModeloUtilizavel).toBe(false);
    });

    it('provedor ativo com chave e modelo liberado: true', async () => {
      gravarProvedores(provedorDe('openai', { chave: CHAVE_SECRETA, modelos: [modelo('m1', { liberado: true })] }));

      expect((await estadoDe()).temModeloUtilizavel).toBe(true);
    });

    it('provedor sem chave que dispensa autenticação (llama.cpp local) conta como utilizável', async () => {
      gravarProvedores(provedorDe('llamacpp', { autenticacao: 'nenhuma', modelos: [modelo('qwen-local', { liberado: true })] }));

      expect((await estadoDe()).temModeloUtilizavel).toBe(true);
    });

    it.each([
      ['provedor inativo', provedorDe('openai', { ativo: false, chave: CHAVE_SECRETA, modelos: [modelo('m1', { liberado: true })] })],
      ['provedor sem chave e que exige autenticação', provedorDe('openai', { modelos: [modelo('m1', { liberado: true })] })],
      ['provedor sem nenhum modelo liberado', provedorDe('openai', { chave: CHAVE_SECRETA, modelos: [modelo('m1'), modelo('m2')] })]
    ])('%s: false', async (_nome, provedor) => {
      gravarProvedores(provedor);

      expect((await estadoDe()).temModeloUtilizavel).toBe(false);
    });

    it('basta um provedor utilizável entre vários que não servem', async () => {
      gravarProvedores(
        provedorDe('openai', { chave: CHAVE_SECRETA, modelos: [modelo('m1')] }),
        provedorDe('anthropic', { id: 'p-certo', chave: CHAVE_SECRETA, modelos: [modelo('m2', { liberado: true })] }),
        provedorDe('google', { ativo: false, chave: CHAVE_SECRETA, modelos: [modelo('m3', { liberado: true })] })
      );

      expect((await estadoDe()).temModeloUtilizavel).toBe(true);
    });

    it('concorda com a lista de /api/jogo/modelos: vazia, false; com itens, true', async () => {
      const antes = await request(app).get('/api/jogo/modelos');
      expect(antes.body.modelos).toEqual([]);
      expect((await estadoDe()).temModeloUtilizavel).toBe(false);

      gravarProvedores(provedorDe('openai', { chave: CHAVE_SECRETA, modelos: [modelo('m1', { liberado: true })] }));

      const depois = await request(app).get('/api/jogo/modelos');
      expect(depois.body.modelos).toHaveLength(1);
      expect((await estadoDe()).temModeloUtilizavel).toBe(true);
      // A atualização de preços que a rota dispara é a falsa: a rede nunca foi tocada.
      expect(atualizarPrecos).toHaveBeenCalledTimes(2);
    });
  });

  describe('servidorLocal', () => {
    it('pedido feito neste computador: true', async () => {
      expect((await estadoDe()).servidorLocal).toBe(true);
    });

    it('pedido com X-Forwarded-For (veio por proxy): false', async () => {
      expect((await estadoDe(app, { 'X-Forwarded-For': '203.0.113.9' })).servidorLocal).toBe(false);
    });

    it('Host que não é local (nome apontado para este computador): false', async () => {
      expect((await estadoDe(app, { Host: 'ataque.example' })).servidorLocal).toBe(false);
    });
  });

  describe('tokenAdministrativoDefinido', () => {
    it('sem TOKEN_ADMINISTRATIVO: false', async () => {
      expect((await estadoDe()).tokenAdministrativoDefinido).toBe(false);
    });

    it('TOKEN_ADMINISTRATIVO só com espaços conta como não definido, como na proteção da administração', async () => {
      vi.stubEnv('TOKEN_ADMINISTRATIVO', '   ');

      expect((await estadoDe()).tokenAdministrativoDefinido).toBe(false);
    });

    it('com TOKEN_ADMINISTRATIVO: true, sem revelar o token', async () => {
      vi.stubEnv('TOKEN_ADMINISTRATIVO', TOKEN_SECRETO);

      const resposta = await request(app).get(CAMINHO);

      expect(resposta.body.tokenAdministrativoDefinido).toBe(true);
      expect(resposta.text).not.toContain(TOKEN_SECRETO);
    });
  });

  describe('https', () => {
    it('conexão sem TLS: false', async () => {
      expect((await estadoDe()).https).toBe(false);
    });

    it('X-Forwarded-Proto forjado com CONFIAR_PROXY desligado: false', async () => {
      const servidor = await appNovo({ CONFIAR_PROXY: 'false' });

      expect((await estadoDe(servidor, { 'X-Forwarded-Proto': 'https' })).https).toBe(false);
    });

    it('CONFIAR_PROXY=true e X-Forwarded-Proto=https (nginx com TLS): true', async () => {
      const servidor = await appNovo({ CONFIAR_PROXY: 'true' });

      expect((await estadoDe(servidor, { 'X-Forwarded-Proto': 'https' })).https).toBe(true);
    });

    it('CONFIAR_PROXY=true sem o cabeçalho, ou com http: false', async () => {
      const servidor = await appNovo({ CONFIAR_PROXY: 'true' });

      expect((await estadoDe(servidor)).https).toBe(false);
      expect((await estadoDe(servidor, { 'X-Forwarded-Proto': 'http' })).https).toBe(false);
    });
  });

  describe('limiteJogadasModeloMinuto', () => {
    it('sem variável: 30, o mesmo padrão do limitador de jogadas de modelo', async () => {
      expect((await estadoDe()).limiteJogadasModeloMinuto).toBe(30);
    });

    it('LIMITE_JOGADAS_MODELO_MINUTO muda o valor devolvido', async () => {
      const servidor = await appNovo({ LIMITE_JOGADAS_MODELO_MINUTO: '7' });

      expect((await estadoDe(servidor)).limiteJogadasModeloMinuto).toBe(7);
    });

    it('valor inválido cai no padrão, como no limitador', async () => {
      const servidor = await appNovo({ LIMITE_JOGADAS_MODELO_MINUTO: 'muitas' });

      expect((await estadoDe(servidor)).limiteJogadasModeloMinuto).toBe(30);
    });
  });

  describe('o que a resposta nunca revela', () => {
    it('tem só os 5 campos e nenhum vestígio de chave, endereço ou token', async () => {
      vi.stubEnv('TOKEN_ADMINISTRATIVO', TOKEN_SECRETO);
      gravarProvedores(provedorDe('openai', { nome: 'Provedor Interno', chave: CHAVE_SECRETA, modelos: [modelo('modelo-interno', { liberado: true })] }));

      const resposta = await request(app).get(CAMINHO);

      expect(resposta.status).toBe(200);
      expect(Object.keys(resposta.body).sort()).toEqual(CAMPOS);
      for (const segredo of [CHAVE_SECRETA, ENDERECO_SECRETO, 'interno.exemplo.test', TOKEN_SECRETO, 'Provedor Interno', 'modelo-interno']) {
        expect(resposta.text).not.toContain(segredo);
      }
    });

    it('é pública: responde sem senha de administração, mesmo com token configurado e vindo de fora', async () => {
      vi.stubEnv('TOKEN_ADMINISTRATIVO', TOKEN_SECRETO);

      const resposta = await request(app).get(CAMINHO).set('X-Forwarded-For', '203.0.113.9');

      expect(resposta.status).toBe(200);
      expect(resposta.body.servidorLocal).toBe(false);
      expect(resposta.body.tokenAdministrativoDefinido).toBe(true);
    });
  });
});
