import { Chess } from 'chess.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  aguardarCpuAgente,
  configurarPersistenciaAgente,
  definirCpuAgente,
  forcarPartidaAgente,
  limparEstadoAgenteParaTestes,
  obterTokenAgente
} from '../server/agent';
import { app } from '../server/index';

const TOKEN = 'a'.repeat(64);

function primeiroLegal(fen: string): string {
  const jogo = new Chess(fen);
  const m = jogo.moves({ verbose: true })[0];
  if (!m) throw new Error('sem lances');
  return `${m.from}${m.to}${m.promotion ?? ''}`;
}

function cpuFixo(uciPorFen?: Record<string, string>) {
  definirCpuAgente(async (fen) => {
    if (uciPorFen?.[fen]) return uciPorFen[fen];
    return primeiroLegal(fen);
  });
}

async function aposCpu() {
  await aguardarCpuAgente(5_000);
}

describe('interface /agent (HTTP sem JS)', () => {
  let pasta: string;

  beforeEach(() => {
    process.env.AGENT_TOKEN = TOKEN;
    process.env.NODE_ENV = 'test';
    pasta = mkdtempSync(join(tmpdir(), 'agent-chess-'));
    configurarPersistenciaAgente(pasta);
    limparEstadoAgenteParaTestes();
    cpuFixo();
  });

  afterEach(() => {
    definirCpuAgente(null);
    configurarPersistenciaAgente(null);
    try {
      rmSync(pasta, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('token inválido retorna 404', async () => {
    const r = await request(app).get('/agent/token-curto-invalido');
    expect(r.status).toBe(404);
    const r2 = await request(app).get(`/agent/${'b'.repeat(64)}?format=json`);
    expect(r2.status).toBe(404);
    expect(r2.body.mensagem).toMatch(/inválido/i);
  });

  it('GET /agent/:token mostra estado, FEN e lances legais como links HTML reais', async () => {
    const r = await request(app).get(`/agent/${TOKEN}`);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toMatch(/no-store/);
    expect(r.text).toContain('id="game-state"');
    expect(r.text).toContain('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(r.text).toContain(`href="/agent/${TOKEN}/move/e2e4?version=0"`);
    expect(r.text).toMatch(/e4 — e2e4/);
    expect(r.text).toContain('Nova partida');
    expect(r.text).toContain('Jogar de brancas');
    expect(r.text).toContain('Jogar de pretas');
    expect(r.text).toContain('Desistir');
    expect(r.text).toContain('Voltar lance');
    expect(r.text).toContain('Nível');
    // Sem dependência de JS nos links de lance
    expect(r.text).not.toMatch(/onclick\s*=\s*["'].*move/i);
  });

  it('lance legal persiste na hora e CPU responde em background', async () => {
    const r = await request(app).get(`/agent/${TOKEN}/move/e2e4?version=0`).redirects(0);
    expect(r.status).toBe(303);
    expect(r.headers.location).toBe(`/agent/${TOKEN}`);

    // Imediatamente após o redirect: lance humano já gravado (CPU pode estar pensando)
    const logoApos = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(logoApos.status).toBe(200);
    expect(logoApos.body.lastHumanMove).toBe('e2e4');
    expect(logoApos.body.version).toBeGreaterThanOrEqual(1);

    await aposCpu();
    const estado = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(estado.body.processing).toBe(false);
    expect(estado.body.lastHumanMove).toBe('e2e4');
    expect(estado.body.lastCpuMove).toBeTruthy();
    expect(estado.body.pgn).toMatch(/1\.\s*e4/);
    expect(estado.body.legalMoves.length).toBeGreaterThan(0);
    // humano + CPU incrementam versão (2 passos)
    expect(estado.body.version).toBeGreaterThanOrEqual(2);
  });

  it('JSON do lance retorna 202 enquanto CPU processa', async () => {
    let resolver!: (uci: string) => void;
    const barreira = new Promise<string>((r) => {
      resolver = r;
    });
    definirCpuAgente(async () => barreira);
    const r = await request(app).get(`/agent/${TOKEN}/move/e2e4?version=0&format=json`);
    expect(r.status).toBe(202);
    expect(r.body.processing).toBe(true);
    expect(r.body.lastHumanMove).toBe('e2e4');
    resolver(primeiroLegal(r.body.fen));
    await aposCpu();
    const final = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(final.body.processing).toBe(false);
    expect(final.body.lastCpuMove).toBeTruthy();
  });

  it('lance ilegal é recusado sem alterar versão', async () => {
    const antes = await request(app).get(`/agent/${TOKEN}?format=json`);
    const r = await request(app).get(`/agent/${TOKEN}/move/e2e5?version=0`);
    expect(r.status).toBe(409);
    expect(r.text).toMatch(/ilegal/i);
    const depois = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(depois.body.version).toBe(antes.body.version);
    expect(depois.body.fen).toBe(antes.body.fen);
  });

  it('versão desatualizada e repetição do mesmo endereço não reaplicam o lance', async () => {
    await request(app).get(`/agent/${TOKEN}/move/e2e4?version=0`).redirects(0);
    await aposCpu();
    const apos = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(apos.body.version).toBeGreaterThanOrEqual(2);
    const fen = apos.body.fen as string;
    const ver = apos.body.version as number;

    const rep = await request(app).get(`/agent/${TOKEN}/move/e2e4?version=0`);
    expect(rep.status).toBe(409);
    expect(rep.text).toMatch(/desatualizada/i);

    const final = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(final.body.version).toBe(ver);
    expect(final.body.fen).toBe(fen);
  });

  it('promoção e7e8q no endpoint', async () => {
    // Rei preto longe de e8 para o peão promover
    forcarPartidaAgente({
      version: 2,
      humanColor: 'w',
      fenBase: 'k7/4P3/8/8/8/8/8/4K3 w - - 0 1',
      lancesUci: []
    });
    const r = await request(app).get(`/agent/${TOKEN}/move/e7e8q?version=2`).redirects(0);
    expect(r.status).toBe(303);
    await aposCpu();
    const e = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(e.body.lastHumanMove).toBe('e7e8q');
    const j = new Chess(e.body.fen);
    expect(j.get('e8')?.type).toBe('q');
  });

  it('roque O-O no endpoint', async () => {
    forcarPartidaAgente({
      version: 1,
      humanColor: 'w',
      fenBase: 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
      lancesUci: []
    });
    await request(app).get(`/agent/${TOKEN}/move/e1g1?version=1`).redirects(0);
    await aposCpu();
    const e = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(e.body.lastHumanMove).toBe('e1g1');
    expect(e.body.pgn).toMatch(/O-O|0-0/);
  });

  it('en passant no endpoint', async () => {
    forcarPartidaAgente({
      version: 4,
      humanColor: 'w',
      fenBase: 'rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3',
      lancesUci: []
    });
    await request(app).get(`/agent/${TOKEN}/move/e5d6?version=4`).redirects(0);
    await aposCpu();
    const e = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(e.body.lastHumanMove).toBe('e5d6');
    const j = new Chess(e.body.fen);
    expect(j.get('d6')?.type).toBe('p');
    expect(j.get('d5')).toBeFalsy();
  });

  it('xeque e xeque-mate: mate do humano não chama CPU', async () => {
    let cpuChamadas = 0;
    definirCpuAgente(async (fen) => {
      cpuChamadas += 1;
      return primeiroLegal(fen);
    });
    // Posição antes de Qxf7# (scholar mate)
    forcarPartidaAgente({
      version: 7,
      humanColor: 'w',
      fenBase: 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
      lancesUci: []
    });
    const antes = cpuChamadas;
    await request(app).get(`/agent/${TOKEN}/move/h5f7?version=7`).redirects(0);
    await aposCpu();
    const e = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(e.body.status).toBe('xeque-mate');
    expect(e.body.inCheck).toBe(true);
    expect(e.body.resultado).toMatch(/Xeque-mate/i);
    expect(cpuChamadas).toBe(antes);
    expect(e.body.legalMoves).toEqual([]);
  });

  it('detecta empate por afogamento', async () => {
    forcarPartidaAgente({
      version: 0,
      humanColor: 'w',
      fenBase: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1',
      lancesUci: [],
      status: 'em andamento'
    });
    // reconstruir + avaliar no get
    const e = await request(app).get(`/agent/${TOKEN}?format=json`);
    // forcar já avalia; se pretas a jogar e afogadas:
    expect(e.body.status === 'empate' || e.body.resultado?.toLowerCase().includes('afog') || e.body.legalMoves.length === 0).toBe(true);
    // força avaliação explícita via forcar
    const pub = forcarPartidaAgente({
      version: 0,
      humanColor: 'b',
      fenBase: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1',
      lancesUci: []
    });
    expect(pub.status).toBe('empate');
    expect(pub.resultado).toMatch(/afogamento/i);
  });

  it('resposta da CPU é aplicada em background após o humano', async () => {
    let cpuChamadas = 0;
    definirCpuAgente(async (fen) => {
      cpuChamadas += 1;
      return primeiroLegal(fen);
    });
    await request(app).get(`/agent/${TOKEN}/move/d2d4?version=0`).redirects(0);
    await aposCpu();
    expect(cpuChamadas).toBe(1);
    const e = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(e.body.lastHumanMove).toBe('d2d4');
    expect(e.body.lastCpuMove).toBeTruthy();
    expect(e.body.turn).toBe('white');
    expect(e.body.processing).toBe(false);
  });

  it('humano jogando de pretas: CPU move primeiro em background', async () => {
    let cpuChamadas = 0;
    definirCpuAgente(async (fen) => {
      cpuChamadas += 1;
      return primeiroLegal(fen);
    });
    const r = await request(app).get(`/agent/${TOKEN}/color/black?version=0`).redirects(0);
    expect(r.status).toBe(303);
    await aposCpu();
    expect(cpuChamadas).toBe(1);
    const e = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(e.body.humanColor).toBe('black');
    expect(e.body.turn).toBe('black');
    expect(e.body.lastCpuMove).toBeTruthy();
    expect(e.body.legalMoves.length).toBeGreaterThan(0);
    expect(e.body.processing).toBe(false);
  });

  it('partida encerrada (desistir) recusa novos lances', async () => {
    await request(app).get(`/agent/${TOKEN}/resign?version=0`).redirects(0);
    const e = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(e.body.status).toBe('abandonada');
    expect(e.body.resultado).toMatch(/Abandono/i);
    const mov = await request(app).get(`/agent/${TOKEN}/move/e2e4?version=${e.body.version}`);
    expect(mov.status).toBe(409);
    expect(mov.text).toMatch(/encerrada|abandon/i);
  });

  it('API JSON /api/agent e Cache-Control', async () => {
    const r = await request(app).get(`/api/agent/${TOKEN}`);
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toMatch(/no-store/);
    expect(r.body.gameId).toBeTruthy();
    expect(r.body.fen).toBeTruthy();
    expect(Array.isArray(r.body.legalMoves)).toBe(true);
  });

  it('nível da CPU e nova partida via links', async () => {
    await request(app).get(`/agent/${TOKEN}/level/400?version=0`).redirects(0);
    let e = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(e.body.nivel).toBe('400');
    expect(e.body.version).toBe(1);

    await request(app).get(`/agent/${TOKEN}/new?version=1`).redirects(0);
    e = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(e.body.version).toBe(2);
    expect(e.body.fen).toContain('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq');
    expect(e.body.nivel).toBe('400');
  });

  it('voltar lance desfaz humano+CPU', async () => {
    await request(app).get(`/agent/${TOKEN}/move/e2e4?version=0`).redirects(0);
    await aposCpu();
    let e = await request(app).get(`/agent/${TOKEN}?format=json`);
    const ver = e.body.version as number;
    expect(ver).toBeGreaterThanOrEqual(2);
    await request(app).get(`/agent/${TOKEN}/undo?version=${ver}`).redirects(0);
    e = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(e.body.fen).toContain('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq');
    expect(e.body.lastHumanMove).toBeNull();
  });

  it('xeque (inCheck) é reportado quando o rei humano está em xeque', async () => {
    forcarPartidaAgente({
      version: 0,
      humanColor: 'b',
      fenBase: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
      lancesUci: []
    });
    // pretas em posição do fool's mate setup — após Qh4 seria mate; sem dama ainda:
    // posição com rei em xeque simples: brancas dão xeque, pretas a jogar
    forcarPartidaAgente({
      version: 0,
      humanColor: 'b',
      fenBase: 'rnbqkbnr/ppppp1pp/5p2/7Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2',
      lancesUci: []
    });
    const e = await request(app).get(`/agent/${TOKEN}?format=json`);
    // Qh5 xinga f7 peão — pode não ser xeque. Força xeque real:
    forcarPartidaAgente({
      version: 0,
      humanColor: 'b',
      fenBase: '4k3/8/8/8/8/8/4R3/4K3 b - - 0 1',
      lancesUci: []
    });
    const e2 = await request(app).get(`/agent/${TOKEN}?format=json`);
    expect(e2.body.inCheck).toBe(true);
    expect(e.body.gameId).toBeTruthy();
  });

  it('obterTokenAgente tem pelo menos 32 bytes', () => {
    const t = obterTokenAgente();
    expect(t.length).toBeGreaterThanOrEqual(64);
  });
});
