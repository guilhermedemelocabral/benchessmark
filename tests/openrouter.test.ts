import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErroHttp } from '../server/limite';
import { app } from '../server/index';
import { trocarCodigoOpenRouter } from '../server/openrouter';
import { configurarPastaDados, lerBanco } from '../server/store';
import {
  desafioS256,
  gerarVerifier,
  guardarPkce,
  lerPkce,
  limparPkce,
  urlAutorizacao
} from '../src/lib/pkce';

// A validação de endereço de fetchProtegido resolve o DNS do provedor; aqui devolve um endereço público fixo, sem rede.
vi.mock('node:dns/promises', async importOriginal => {
  const original = await importOriginal<typeof import('node:dns/promises')>();
  const lookup = vi.fn(async () => [{ address: '203.0.113.10', family: 4 }]);
  return { ...original, lookup, default: { ...original, lookup } };
});

/** Vetor do RFC 7636, apêndice B (https://www.rfc-editor.org/rfc/rfc7636.txt, conferido em 2026-12-05). */
const VERIFIER_RFC = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const DESAFIO_RFC = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const CHAVE_OPENROUTER = 'sk-or-v1-chave-de-teste-que-nao-pode-vazar';

describe('PKCE no navegador', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it('desafioS256 bate com o vetor do RFC 7636', async () => {
    expect(await desafioS256(VERIFIER_RFC)).toBe(DESAFIO_RFC);
  });

  it('gerarVerifier: 43 caracteres base64url e nunca repete', () => {
    const a = gerarVerifier();
    const b = gerarVerifier();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(b).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  describe('urlAutorizacao', () => {
    const base = {
      origem: 'https://xadrez.exemplo.com.br',
      desafio: DESAFIO_RFC,
      state: 'estado-aleatorio',
      limiteUsd: 5 as number | null,
      expiracao: 'never',
      host: 'xadrez.exemplo.com.br'
    };

    it('aponta para /auth da OpenRouter com callback, S256, limite e expiração', () => {
      const url = new URL(urlAutorizacao(base));
      expect(url.origin + url.pathname).toBe('https://openrouter.ai/auth');
      expect(url.searchParams.get('callback_url')).toBe('https://xadrez.exemplo.com.br/conectar/openrouter');
      expect(url.searchParams.get('code_challenge')).toBe(DESAFIO_RFC);
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      expect(url.searchParams.get('limit')).toBe('5');
      expect(url.searchParams.get('expiration')).toBe('never');
      expect(url.searchParams.get('state')).toBe('estado-aleatorio');
      expect(url.searchParams.get('key_label')).toBe('Xeque Régio · xadrez.exemplo.com.br');
    });

    it('o callback_url vai codificado e o texto cru traz os pares esperados', () => {
      const texto = urlAutorizacao(base);
      expect(texto).toContain('callback_url=https%3A%2F%2Fxadrez.exemplo.com.br%2Fconectar%2Fopenrouter');
      expect(texto).toContain('code_challenge_method=S256');
      expect(texto).toContain('limit=5');
      expect(texto).toContain('expiration=never');
    });

    it('nunca leva o verifier', () => {
      const verifier = gerarVerifier();
      const texto = urlAutorizacao({ ...base, desafio: DESAFIO_RFC, state: 'abc' });
      expect(texto).not.toContain(verifier);
      expect(texto).not.toContain(VERIFIER_RFC);
      expect(texto).not.toMatch(/verifier/i);
    });

    it('limiteUsd null omite o limit', () => {
      const url = new URL(urlAutorizacao({ ...base, limiteUsd: null }));
      expect(url.searchParams.has('limit')).toBe(false);
      expect(url.searchParams.get('expiration')).toBe('never');
    });
  });

  describe('verifier em sessionStorage', () => {
    it('guarda, lê e limpa; só na sessionStorage, na chave combinada', () => {
      guardarPkce({ verifier: VERIFIER_RFC, state: 'abc' });
      expect(lerPkce()).toEqual({ verifier: VERIFIER_RFC, state: 'abc' });
      expect(sessionStorage.getItem('xeque-regio:openrouter-pkce')).toContain(VERIFIER_RFC);
      expect(localStorage.length).toBe(0);
      limparPkce();
      expect(lerPkce()).toBeNull();
      expect(sessionStorage.getItem('xeque-regio:openrouter-pkce')).toBeNull();
    });

    it('volta sem verifier: lerPkce devolve null quando nada foi salvo', () => {
      expect(lerPkce()).toBeNull();
    });

    it('lerPkce devolve null para conteúdo quebrado ou incompleto', () => {
      sessionStorage.setItem('xeque-regio:openrouter-pkce', '{não é json');
      expect(lerPkce()).toBeNull();
      sessionStorage.setItem('xeque-regio:openrouter-pkce', JSON.stringify({ verifier: VERIFIER_RFC }));
      expect(lerPkce()).toBeNull();
      sessionStorage.setItem('xeque-regio:openrouter-pkce', JSON.stringify({ verifier: '', state: 'abc' }));
      expect(lerPkce()).toBeNull();
    });
  });
});

type Chamada = { url: string; init: RequestInit };

function fetchFalso(resposta: { status?: number; corpo?: unknown } | (() => Promise<Response>)) {
  const chamadas: Chamada[] = [];
  const falso = (async (url: string | URL | Request, init?: RequestInit) => {
    chamadas.push({ url: String(url), init: init ?? {} });
    if (typeof resposta === 'function') return resposta();
    return new Response(JSON.stringify(resposta.corpo ?? {}), {
      status: resposta.status ?? 200,
      headers: { 'content-type': 'application/json' }
    });
  }) as typeof fetch;
  return { fetch: falso, chamadas };
}

async function erroDe(promessa: Promise<unknown>): Promise<ErroHttp> {
  try {
    await promessa;
  } catch (erro) {
    expect(erro).toBeInstanceOf(ErroHttp);
    return erro as ErroHttp;
  }
  throw new Error('Era esperado um erro.');
}

describe('trocarCodigoOpenRouter', () => {
  it('POST em /api/v1/auth/keys com code, code_verifier e S256; devolve a chave', async () => {
    const { fetch, chamadas } = fetchFalso({ corpo: { key: CHAVE_OPENROUTER } });
    const chave = await trocarCodigoOpenRouter('codigo-123', VERIFIER_RFC, { fetch });
    expect(chave).toBe(CHAVE_OPENROUTER);
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].url).toBe('https://openrouter.ai/api/v1/auth/keys');
    expect(chamadas[0].init.method).toBe('POST');
    expect(new Headers(chamadas[0].init.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(String(chamadas[0].init.body))).toEqual({
      code: 'codigo-123',
      code_verifier: VERIFIER_RFC,
      code_challenge_method: 'S256'
    });
    expect(chamadas[0].init.signal).toBeDefined();
  });

  it('403 da OpenRouter vira 401 pedindo para recomeçar', async () => {
    const { fetch } = fetchFalso({ status: 403, corpo: { error: { message: 'Invalid code or code_verifier' } } });
    const erro = await erroDe(trocarCodigoOpenRouter('codigo-123', VERIFIER_RFC, { fetch }));
    expect(erro.status).toBe(401);
    expect(erro.message).toBe('A OpenRouter recusou o código. Recomece a conexão.');
  });

  it.each([400, 405, 429, 500, 503])('status %i da OpenRouter vira 502', async status => {
    const { fetch } = fetchFalso({ status, corpo: { error: { message: 'x' } } });
    const erro = await erroDe(trocarCodigoOpenRouter('codigo-123', VERIFIER_RFC, { fetch }));
    expect(erro.status).toBe(502);
  });

  it('falha de rede vira 502', async () => {
    const { fetch } = fetchFalso(() => Promise.reject(new TypeError('fetch failed')));
    const erro = await erroDe(trocarCodigoOpenRouter('codigo-123', VERIFIER_RFC, { fetch }));
    expect(erro.status).toBe(502);
  });

  it('200 sem chave na resposta vira 502', async () => {
    for (const corpo of [{}, { key: '' }, { key: 42 }, null]) {
      const { fetch } = fetchFalso({ corpo });
      const erro = await erroDe(trocarCodigoOpenRouter('codigo-123', VERIFIER_RFC, { fetch }));
      expect(erro.status).toBe(502);
    }
  });

  it('resposta que não é JSON vira 502', async () => {
    const { fetch } = fetchFalso(() => Promise.resolve(new Response('<html>oi</html>', { status: 200 })));
    const erro = await erroDe(trocarCodigoOpenRouter('codigo-123', VERIFIER_RFC, { fetch }));
    expect(erro.status).toBe(502);
  });

  it('a mensagem de erro nunca repete o corpo da resposta nem o código', async () => {
    const { fetch } = fetchFalso({ status: 500, corpo: { error: { message: `segredo ${CHAVE_OPENROUTER}` } } });
    const erro = await erroDe(trocarCodigoOpenRouter('codigo-secreto-123', VERIFIER_RFC, { fetch }));
    expect(erro.message).not.toContain(CHAVE_OPENROUTER);
    expect(erro.message).not.toContain('codigo-secreto-123');
  });

  it('desiste depois de 15 s sem resposta (502)', async () => {
    vi.useFakeTimers();
    try {
      const falso = ((_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, rejeitar) => {
          init?.signal?.addEventListener('abort', () => rejeitar(new DOMException('abortado', 'AbortError')));
        })) as unknown as typeof fetch;
      const pendente = erroDe(trocarCodigoOpenRouter('codigo-123', VERIFIER_RFC, { fetch: falso }));
      await vi.advanceTimersByTimeAsync(14_999);
      let terminou = false;
      void pendente.then(() => { terminou = true; });
      await vi.advanceTimersByTimeAsync(0);
      expect(terminou).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect((await pendente).status).toBe(502);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['code com espaço', 'codigo 123', VERIFIER_RFC],
    ['code vazio', '', VERIFIER_RFC],
    ['verifier vazio', 'codigo-123', ''],
    ['verifier com espaço', 'codigo-123', 'verifier com espaco'],
    ['code com quebra de linha', 'codigo\n123', VERIFIER_RFC],
    ['verifier com barra', 'codigo-123', 'a/b'],
    ['code com acento', 'código', VERIFIER_RFC]
  ])('%s → 400 sem chamar o fetch', async (_nome, code, verifier) => {
    const { fetch, chamadas } = fetchFalso({ corpo: { key: CHAVE_OPENROUTER } });
    const erro = await erroDe(trocarCodigoOpenRouter(code, verifier, { fetch }));
    expect(erro.status).toBe(400);
    expect(chamadas).toHaveLength(0);
  });

  it('aceita o alfabeto inteiro [A-Za-z0-9._~-]', async () => {
    const { fetch, chamadas } = fetchFalso({ corpo: { key: CHAVE_OPENROUTER } });
    await trocarCodigoOpenRouter('Aa09._~-', 'Zz90-~_.', { fetch });
    expect(chamadas).toHaveLength(1);
  });
});

describe('POST /api/administracao/openrouter/trocar', () => {
  const rota = '/api/administracao/openrouter/trocar';
  const tokenAntigo = process.env.TOKEN_ADMINISTRATIVO;
  let pasta: string;
  let registroDeErros: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    delete process.env.TOKEN_ADMINISTRATIVO;
    // O tratador de erros do servidor escreve cada falha em console.error; aqui isso é esperado e vira conferência.
    registroDeErros = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    pasta = mkdtempSync(join(tmpdir(), 'openrouter-chess-'));
    configurarPastaDados(pasta);
  });

  afterEach(() => {
    registroDeErros.mockRestore();
    vi.unstubAllGlobals();
    configurarPastaDados(null);
    rmSync(pasta, { recursive: true, force: true });
    if (tokenAntigo === undefined) delete process.env.TOKEN_ADMINISTRATIVO;
    else process.env.TOKEN_ADMINISTRATIVO = tokenAntigo;
  });

  it('vindo de proxy sem token → 403, sem tocar na rede', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const r = await request(app)
      .post(rota)
      .set('X-Forwarded-For', '203.0.113.9')
      .send({ code: 'codigo-123', codeVerifier: VERIFIER_RFC });
    expect(r.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('corpo inválido → 400', async () => {
    const r = await request(app).post(rota).send({ code: 'codigo-123' });
    expect(r.status).toBe(400);
  });

  it('code com espaço → 400 sem chamar a rede', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const r = await request(app).post(rota).send({ code: 'codigo 123', codeVerifier: VERIFIER_RFC });
    expect(r.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('troca o código, grava pelo mesmo caminho da chave colada e devolve só o provedor mascarado', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', (async (url: string | URL | Request) => {
      urls.push(String(url));
      const alvo = String(url);
      if (alvo === 'https://openrouter.ai/api/v1/auth/keys') return Response.json({ key: CHAVE_OPENROUTER });
      if (alvo === 'https://openrouter.ai/api/v1/key') return Response.json({ data: { label: 'Xeque Régio' } });
      if (alvo === 'https://openrouter.ai/api/v1/models') {
        return Response.json({ data: [{ id: 'anthropic/claude-haiku-5.5', name: 'Haiku', architecture: { output_modalities: ['text'] } }] });
      }
      return new Response('não esperado', { status: 500 });
    }) as typeof fetch);

    const r = await request(app).post(rota).send({ code: 'codigo-123', codeVerifier: VERIFIER_RFC });
    expect(r.status).toBe(200);
    expect(r.body.provedor).toMatchObject({ tipo: 'openrouter', ativo: true, chaveConfigurada: true });
    expect(JSON.stringify(r.body)).not.toContain(CHAVE_OPENROUTER);
    expect(urls[0]).toBe('https://openrouter.ai/api/v1/auth/keys');
    expect(lerBanco().provedores.find(p => p.tipo === 'openrouter')?.chave).toBe(CHAVE_OPENROUTER);
  });

  it('a OpenRouter recusar o código → 401 e nada é gravado', async () => {
    vi.stubGlobal('fetch', (async () => new Response('{}', { status: 403 })) as typeof fetch);
    const r = await request(app).post(rota).send({ code: 'codigo-123', codeVerifier: VERIFIER_RFC });
    expect(r.status).toBe(401);
    expect(r.body.mensagem).toBe('A OpenRouter recusou o código. Recomece a conexão.');
    expect(lerBanco().provedores.find(p => p.tipo === 'openrouter')?.chave).toBeUndefined();
    // Nem o código nem o verifier vão para o registro do servidor.
    const registrado = registroDeErros.mock.calls.flat().join(' ');
    expect(registrado).not.toContain('codigo-123');
    expect(registrado).not.toContain(VERIFIER_RFC);
  });

  it('a OpenRouter recusar a chave recém-criada → 401 pedindo para recomeçar (não "copiou a chave"), e nada é gravado', async () => {
    vi.stubGlobal('fetch', (async (url: string | URL | Request) => {
      const alvo = String(url);
      if (alvo === 'https://openrouter.ai/api/v1/auth/keys') return Response.json({ key: CHAVE_OPENROUTER });
      if (alvo === 'https://openrouter.ai/api/v1/key') return Response.json({ error: { message: 'No auth credentials found' } }, { status: 401 });
      return new Response('não esperado', { status: 500 });
    }) as typeof fetch);
    const r = await request(app).post(rota).send({ code: 'codigo-123', codeVerifier: VERIFIER_RFC });
    expect(r.status).toBe(401);
    expect(r.body.mensagem).toBe('A OpenRouter recusou a chave criada. Recomece a conexão.');
    expect(lerBanco().provedores.find(p => p.tipo === 'openrouter')?.chave).toBeUndefined();
    expect(JSON.stringify(r.body)).not.toContain(CHAVE_OPENROUTER);
  });
});
