/**
 * Interface HTTP sem JavaScript para agentes controlarem uma partida vs CPU.
 *
 * Fluxo assíncrono (evita 502 do proxy / corrida com Stockfish):
 * 1. Aceita lance humano, valida, aplica e PERSISTE imediatamente
 * 2. Marca cpuBusy e devolve resposta rápida (redirect / 202)
 * 3. Stockfish roda em background (fora do request)
 * 4. Agente consulta GET /agent/:token até cpuBusy=false e ser sua vez
 */
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import {
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import type { NivelClassico } from '../src/types';
import { CATALOGO_NIVEIS, metaNivel, normalizarNivel } from '../src/lib/niveis';
import { motorStockfish } from './stockfish';

export type StatusAgente =
  | 'em andamento'
  | 'cpu-pensando'
  | 'xeque-mate'
  | 'empate'
  | 'abandonada';

export interface LanceLegal {
  uci: string;
  san: string;
}

export interface EstadoAgentePublico {
  gameId: string;
  version: number;
  humanColor: 'white' | 'black';
  turn: 'white' | 'black';
  status: StatusAgente;
  /** true enquanto a CPU calcula em background */
  processing: boolean;
  fen: string;
  pgn: string;
  lastCpuMove: string | null;
  lastHumanMove: string | null;
  nivel: NivelClassico;
  inCheck: boolean;
  resultado: string | null;
  legalMoves: LanceLegal[];
  /** ISO — prova de frescura do estado lido do disco neste request */
  serverTime: string;
  atualizadaEm: number;
  mensagem?: string;
}

interface PartidaAgenteInterna {
  gameId: string;
  version: number;
  humanColor: Color;
  nivel: NivelClassico;
  fenBase?: string;
  lancesUci: string[];
  lastCpuMove: string | null;
  lastHumanMove: string | null;
  status: Exclude<StatusAgente, 'cpu-pensando'>;
  /** CPU em background — o status público vira cpu-pensando */
  cpuBusy: boolean;
  cpuErro: string | null;
  resultado: string | null;
  atualizadaEm: number;
}

export type ResultadoAcaoAgente =
  | { ok: true; estado: EstadoAgentePublico; processando?: boolean }
  | { ok: false; estado: EstadoAgentePublico; erro: string };

type CpuFn = (fen: string, nivel: NivelClassico) => Promise<string>;

const pasta = resolve(process.cwd(), '.dados-locais');
const arquivoToken = resolve(pasta, 'agent-token.txt');
const arquivoPartida = resolve(pasta, 'agent-partida.json');

const NIVEIS: NivelClassico[] = CATALOGO_NIVEIS.map((n) => n.id);
const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/i;
/** Teto de pensamento da CPU no modo agente (ms) — evita 502 / travas. */
const AGENTE_MOVETIME_MAX_MS = 1_500;
/** Timeout total da chamada Stockfish no agente (inclui fila/início). */
const AGENTE_CPU_TIMEOUT_MS = 8_000;

let tokenCache: string | null = null;
let cpuFn: CpuFn = cpuPadrao;
let pastaPersistencia = pasta;
let arquivoTokenPath = arquivoToken;
let arquivoPartidaPath = arquivoPartida;

/** Fila serial de mutações (evita corrida GET×MOVE no mesmo array de lances). */
let filaMutacao: Promise<unknown> = Promise.resolve();
/** Job de CPU em andamento (no máximo um). */
let jobCpu: Promise<void> | null = null;

function enfileirarMutacao<T>(fn: () => T | Promise<T>): Promise<T> {
  const tarefa = filaMutacao.then(() => fn(), () => fn());
  filaMutacao = tarefa.then(
    () => undefined,
    () => undefined
  );
  return tarefa;
}

function garantirPasta(): void {
  mkdirSync(pastaPersistencia, { recursive: true });
}

function primeiroLanceLegal(fen: string): string {
  const jogo = new Chess(fen);
  const m = jogo.moves({ verbose: true })[0];
  if (!m) throw new Error('Sem lances legais para a CPU.');
  return `${m.from}${m.to}${m.promotion ?? ''}`;
}

/**
 * Stockfish com timeout rígido + fallback legal.
 * Nunca deve travar o worker do agente indefinidamente.
 */
async function cpuPadrao(fen: string, nivel: NivelClassico): Promise<string> {
  const meta = metaNivel(nivel);
  const tempoVirtual = Math.min(AGENTE_MOVETIME_MAX_MS * 10, Math.max(meta.movetime * 10, 5_000));
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), AGENTE_CPU_TIMEOUT_MS);
  try {
    const r = await motorStockfish.jogar(fen, nivel, tempoVirtual, controle.signal);
    if (r.melhorJogada && UCI_RE.test(r.melhorJogada)) return r.melhorJogada.toLowerCase();
    return primeiroLanceLegal(fen);
  } catch (erro) {
    console.error(
      `[agent] Stockfish indisponível/timeout (${AGENTE_CPU_TIMEOUT_MS}ms), fallback legal:`,
      erro instanceof Error ? erro.message : erro
    );
    return primeiroLanceLegal(fen);
  } finally {
    clearTimeout(timer);
  }
}

export function definirCpuAgente(fn: CpuFn | null): void {
  cpuFn = fn ?? cpuPadrao;
}

export function configurarPersistenciaAgente(dir: string | null): void {
  if (!dir) {
    pastaPersistencia = pasta;
    arquivoTokenPath = arquivoToken;
    arquivoPartidaPath = arquivoPartida;
  } else {
    pastaPersistencia = dir;
    arquivoTokenPath = resolve(dir, 'agent-token.txt');
    arquivoPartidaPath = resolve(dir, 'agent-partida.json');
  }
  tokenCache = null;
  jobCpu = null;
  filaMutacao = Promise.resolve();
}

export function limparEstadoAgenteParaTestes(): void {
  tokenCache = null;
  jobCpu = null;
  filaMutacao = Promise.resolve();
  try {
    if (existsSync(arquivoPartidaPath)) unlinkSync(arquivoPartidaPath);
  } catch {
    /* ignore */
  }
}

/** Aguarda o job de CPU (testes). */
export async function aguardarCpuAgente(timeoutMs = 8_000): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const p = existsSync(arquivoPartidaPath) ? carregarPartidaSync() : null;
    if (!jobCpu && (!p || !p.cpuBusy)) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timeout aguardando CPU do agente.');
}

export function obterTokenAgente(): string {
  if (tokenCache) return tokenCache;
  const env = process.env.AGENT_TOKEN?.trim();
  if (env && env.length >= 32) {
    tokenCache = env;
    return tokenCache;
  }
  garantirPasta();
  if (existsSync(arquivoTokenPath)) {
    const lido = readFileSync(arquivoTokenPath, 'utf8').trim();
    if (lido.length >= 32) {
      tokenCache = lido;
      return tokenCache;
    }
  }
  const gerado = randomBytes(32).toString('hex');
  writeFileSync(arquivoTokenPath, gerado, { mode: 0o600 });
  tokenCache = gerado;
  return tokenCache;
}

export function tokenAgenteValido(token: string): boolean {
  if (!token || token.length < 32) return false;
  const esperado = obterTokenAgente();
  try {
    const a = Buffer.from(token);
    const b = Buffer.from(esperado);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function corPublica(c: Color): 'white' | 'black' {
  return c === 'w' ? 'white' : 'black';
}

function novaPartida(humanColor: Color = 'w', nivel: NivelClassico = '1200'): PartidaAgenteInterna {
  return {
    gameId: randomUUID().replace(/-/g, '').slice(0, 8),
    version: 0,
    humanColor,
    nivel: normalizarNivel(nivel),
    lancesUci: [],
    lastCpuMove: null,
    lastHumanMove: null,
    status: 'em andamento',
    cpuBusy: false,
    cpuErro: null,
    resultado: null,
    atualizadaEm: Date.now()
  };
}

function normalizarPartida(dados: Partial<PartidaAgenteInterna>): PartidaAgenteInterna {
  const base = novaPartida(
    dados.humanColor === 'b' ? 'b' : 'w',
    normalizarNivel(dados.nivel)
  );
  return {
    ...base,
    gameId: typeof dados.gameId === 'string' && dados.gameId ? dados.gameId : base.gameId,
    version: typeof dados.version === 'number' && dados.version >= 0 ? dados.version : 0,
    fenBase: dados.fenBase,
    lancesUci: Array.isArray(dados.lancesUci)
      ? dados.lancesUci.filter((u): u is string => typeof u === 'string')
      : [],
    lastCpuMove: dados.lastCpuMove ?? null,
    lastHumanMove: dados.lastHumanMove ?? null,
    status:
      dados.status === 'xeque-mate' || dados.status === 'empate' || dados.status === 'abandonada'
        ? dados.status
        : 'em andamento',
    cpuBusy: Boolean(dados.cpuBusy),
    cpuErro: dados.cpuErro ?? null,
    resultado: dados.resultado ?? null,
    atualizadaEm: dados.atualizadaEm ?? Date.now()
  };
}

/**
 * Disco é a fonte da verdade (não memória).
 * Sempre relê o arquivo — sobrevive a reinícios e evita partidas “fantasma”
 * entre processos/workers.
 */
function carregarPartidaSync(): PartidaAgenteInterna {
  garantirPasta();
  if (existsSync(arquivoPartidaPath)) {
    try {
      const raw = readFileSync(arquivoPartidaPath, 'utf8').trim();
      if (raw) {
        const dados = JSON.parse(raw) as Partial<PartidaAgenteInterna>;
        const p = normalizarPartida(dados);
        const antes = p.lancesUci.join(',');
        const reparado = repararHistorico(p);
        if (reparado.lancesUci.join(',') !== antes) {
          persistirSync(reparado);
        }
        return reparado;
      }
    } catch (erro) {
      console.error('[agent] partida corrompida, recriando:', erro);
    }
  }
  const nova = novaPartida();
  persistirSync(nova);
  return nova;
}

/** Descarta lances ilegais no final do histórico (estado sujo de corridas). */
function repararHistorico(p: PartidaAgenteInterna): PartidaAgenteInterna {
  const jogo = p.fenBase ? new Chess(p.fenBase) : new Chess();
  const validos: string[] = [];
  for (const uci of p.lancesUci) {
    try {
      aplicarUci(jogo, uci);
      validos.push(uci.toLowerCase());
    } catch {
      console.error(`[agent] removendo lance inválido do histórico: ${uci}`);
      break;
    }
  }
  if (validos.length === p.lancesUci.length && !p.cpuBusy) {
    // ainda recalcula last*
  }
  p.lancesUci = validos;
  recalcularUltimos(p);
  // Se morreu no meio do pensamento da CPU, limpa flag e deixa re-agendar
  if (p.cpuBusy) {
    // mantém cpuBusy se ainda for vez da CPU — senão limpa
    try {
      const j = reconstruirJogo(p);
      if (p.status !== 'em andamento' || j.turn() === p.humanColor) {
        p.cpuBusy = false;
      }
    } catch {
      p.cpuBusy = false;
    }
  }
  if (p.status === 'em andamento') {
    try {
      avaliarTermino(reconstruirJogo(p), p);
    } catch {
      /* ignore */
    }
  }
  return p;
}

function recalcularUltimos(p: PartidaAgenteInterna): void {
  p.lastCpuMove = null;
  p.lastHumanMove = null;
  let lado: Color = 'w';
  for (const uci of p.lancesUci) {
    if (lado === p.humanColor) p.lastHumanMove = uci;
    else p.lastCpuMove = uci;
    lado = lado === 'w' ? 'b' : 'w';
  }
}

/** Grava atômica (tmp + fsync + rename) — não perde lance se o processo cair. */
function persistirSync(p: PartidaAgenteInterna): void {
  p.atualizadaEm = Date.now();
  garantirPasta();
  const json = JSON.stringify(p, null, 2);
  const tmp = `${arquivoPartidaPath}.${process.pid}.tmp`;
  writeFileSync(tmp, json, { mode: 0o600 });
  try {
    const fd = openSync(tmp, 'r+');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, arquivoPartidaPath);
    // fsync do diretório melhora durabilidade em alguns FS
    try {
      const dirFd = openSync(pastaPersistencia, 'r');
      try {
        fsyncSync(dirFd);
      } finally {
        closeSync(dirFd);
      }
    } catch {
      /* ignore */
    }
  } catch (erro) {
    try {
      unlinkSync(tmp);
    } catch {
      /* ignore */
    }
    throw erro;
  }
}

function reconstruirJogo(p: PartidaAgenteInterna): Chess {
  const jogo = p.fenBase ? new Chess(p.fenBase) : new Chess();
  for (const uci of p.lancesUci) {
    aplicarUci(jogo, uci);
  }
  return jogo;
}

function aplicarUci(jogo: Chess, uci: string): ReturnType<Chess['move']> {
  if (!UCI_RE.test(uci)) throw new Error(`Lance UCI inválido: ${uci}`);
  const from = uci.slice(0, 2) as Square;
  const to = uci.slice(2, 4) as Square;
  const promo = uci[4]?.toLowerCase() as PieceSymbol | undefined;
  try {
    const mov = jogo.move({ from, to, promotion: promo });
    if (!mov) throw new Error(`Lance ilegal: ${uci}`);
    return mov;
  } catch (erro) {
    if (erro instanceof Error && /ilegal|inválido|Invalid move/i.test(erro.message)) throw erro;
    throw new Error(`Lance ilegal: ${uci}`);
  }
}

function lancesLegais(jogo: Chess): LanceLegal[] {
  return jogo.moves({ verbose: true }).map((m) => ({
    uci: `${m.from}${m.to}${m.promotion ?? ''}`,
    san: m.san
  }));
}

function avaliarTermino(jogo: Chess, p: PartidaAgenteInterna): void {
  if (jogo.isCheckmate()) {
    const vencedor = jogo.turn() === 'w' ? 'b' : 'w';
    p.status = 'xeque-mate';
    p.cpuBusy = false;
    const humanoVenceu = vencedor === p.humanColor;
    p.resultado = humanoVenceu
      ? `Xeque-mate — vitória do humano (${corPublica(vencedor)})`
      : `Xeque-mate — vitória da CPU (${corPublica(vencedor)})`;
    return;
  }
  if (jogo.isStalemate()) {
    p.status = 'empate';
    p.cpuBusy = false;
    p.resultado = 'Empate por afogamento';
    return;
  }
  if (jogo.isThreefoldRepetition()) {
    p.status = 'empate';
    p.cpuBusy = false;
    p.resultado = 'Empate por repetição tripla';
    return;
  }
  if (jogo.isInsufficientMaterial()) {
    p.status = 'empate';
    p.cpuBusy = false;
    p.resultado = 'Empate por material insuficiente';
    return;
  }
  if (jogo.isDrawByFiftyMoves()) {
    p.status = 'empate';
    p.cpuBusy = false;
    p.resultado = 'Empate pela regra dos cinquenta lances';
    return;
  }
  if (jogo.isDraw()) {
    p.status = 'empate';
    p.cpuBusy = false;
    p.resultado = 'Empate';
  }
}

function estadoPublico(p: PartidaAgenteInterna, mensagem?: string): EstadoAgentePublico {
  let jogo: Chess;
  try {
    jogo = reconstruirJogo(p);
  } catch {
    // último recurso
    const limpo = novaPartida(p.humanColor, p.nivel);
    limpo.version = p.version;
    limpo.gameId = p.gameId;
    persistirSync(limpo);
    jogo = reconstruirJogo(limpo);
    p = limpo;
  }
  const turno = jogo.turn();
  const processando = Boolean(p.cpuBusy) && p.status === 'em andamento';
  const humanosPodemJogar =
    p.status === 'em andamento' && !processando && turno === p.humanColor;
  const statusPublico: StatusAgente = processando ? 'cpu-pensando' : p.status;
  const msg =
    mensagem ||
    p.cpuErro ||
    (processando ? 'CPU pensando… atualize esta página em instantes.' : undefined);
  return {
    gameId: p.gameId,
    version: p.version,
    humanColor: corPublica(p.humanColor),
    turn: corPublica(turno),
    status: statusPublico,
    processing: processando,
    fen: jogo.fen(),
    pgn: jogo.pgn() || '[nenhum lance]',
    lastCpuMove: p.lastCpuMove,
    lastHumanMove: p.lastHumanMove,
    nivel: p.nivel,
    inCheck: jogo.inCheck(),
    resultado: p.resultado,
    legalMoves: humanosPodemJogar ? lancesLegais(jogo) : [],
    serverTime: new Date().toISOString(),
    atualizadaEm: p.atualizadaEm,
    mensagem: msg
  };
}

function parseVersion(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) return null;
  return n;
}

function checarVersao(p: PartidaAgenteInterna, versionRaw: unknown): string | null {
  const v = parseVersion(versionRaw);
  if (v === null) return 'Parâmetro version ausente ou inválido.';
  if (v !== p.version) {
    return `Versão desatualizada (recebida ${v}, atual ${p.version}). O estado não foi alterado.`;
  }
  return null;
}

/**
 * Agenda CPU em background se for a vez dela e ainda não houver job.
 * Nunca bloqueia o request HTTP.
 */
function agendarCpuSeNecessario(): void {
  if (jobCpu) return;
  const snap = carregarPartidaSync();
  if (snap.status !== 'em andamento') return;
  let precisa = snap.cpuBusy;
  if (!precisa) {
    try {
      const j = reconstruirJogo(snap);
      precisa = j.turn() !== snap.humanColor;
    } catch {
      return;
    }
  }
  if (!precisa) return;

  jobCpu = (async () => {
    try {
      // Marca busy + persiste antes de pensar
      const prep = await enfileirarMutacao(() => {
        const p = carregarPartidaSync();
        if (p.status !== 'em andamento') return null;
        let jogo: Chess;
        try {
          jogo = reconstruirJogo(p);
        } catch {
          return null;
        }
        if (jogo.turn() === p.humanColor) {
          if (p.cpuBusy) {
            p.cpuBusy = false;
            persistirSync(p);
          }
          return null;
        }
        p.cpuBusy = true;
        p.cpuErro = null;
        persistirSync(p);
        return { fen: jogo.fen(), nivel: p.nivel, version: p.version, gameId: p.gameId };
      });
      if (!prep) return;

      let uci: string;
      try {
        uci = (await cpuFn(prep.fen, prep.nivel)).toLowerCase();
      } catch (erro) {
        const msg = erro instanceof Error ? erro.message : String(erro);
        console.error(`[agent] CPU falhou: ${msg}`);
        // fallback legal
        await enfileirarMutacao(() => {
          const p = carregarPartidaSync();
          if (p.gameId !== prep.gameId || p.version !== prep.version) return;
          try {
            const jogo = reconstruirJogo(p);
            const legais = lancesLegais(jogo);
            if (legais.length) {
              const fb = legais[0].uci;
              aplicarUci(jogo, fb);
              p.lancesUci.push(fb);
              p.lastCpuMove = fb;
              avaliarTermino(jogo, p);
            } else {
              avaliarTermino(jogo, p);
            }
          } catch (e2) {
            p.cpuErro = `CPU falhou: ${msg}`;
          }
          p.cpuBusy = false;
          p.version += 1;
          persistirSync(p);
        });
        return;
      }

      if (!UCI_RE.test(uci)) {
        await enfileirarMutacao(() => {
          const p = carregarPartidaSync();
          if (p.gameId !== prep.gameId || p.version !== prep.version) return;
          const jogo = reconstruirJogo(p);
          const legais = lancesLegais(jogo);
          uci = legais[0]?.uci ?? '';
          if (!uci) {
            avaliarTermino(jogo, p);
            p.cpuBusy = false;
            p.version += 1;
            persistirSync(p);
            return;
          }
          aplicarUci(jogo, uci);
          p.lancesUci.push(uci);
          p.lastCpuMove = uci;
          avaliarTermino(jogo, p);
          p.cpuBusy = false;
          p.cpuErro = null;
          p.version += 1;
          persistirSync(p);
        });
        return;
      }

      await enfileirarMutacao(() => {
        const p = carregarPartidaSync();
        // Só aplica se o estado ainda for o que a CPU viu
        if (p.gameId !== prep.gameId || p.version !== prep.version) {
          console.error('[agent] estado mudou durante CPU; descartando lance');
          return;
        }
        try {
          const jogo = reconstruirJogo(p);
          if (jogo.turn() === p.humanColor) {
            p.cpuBusy = false;
            persistirSync(p);
            return;
          }
          try {
            aplicarUci(jogo, uci);
          } catch {
            const legais = lancesLegais(jogo);
            if (!legais.length) {
              avaliarTermino(jogo, p);
              p.cpuBusy = false;
              p.version += 1;
              persistirSync(p);
              return;
            }
            uci = legais[0].uci;
            aplicarUci(jogo, uci);
          }
          p.lancesUci.push(uci);
          p.lastCpuMove = uci;
          avaliarTermino(jogo, p);
          p.cpuBusy = false;
          p.cpuErro = null;
          p.version += 1;
          persistirSync(p);
        } catch (erro) {
          p.cpuBusy = false;
          p.cpuErro = erro instanceof Error ? erro.message : 'Falha ao aplicar lance da CPU';
          p.version += 1;
          persistirSync(p);
        }
      });
    } finally {
      jobCpu = null;
      // Se ainda precisar (ex.: humano pretas + nova partida), reagenda
      try {
        const p = carregarPartidaSync();
        if (p.status === 'em andamento') {
          const j = reconstruirJogo(p);
          if (j.turn() !== p.humanColor || p.cpuBusy) agendarCpuSeNecessario();
        }
      } catch {
        /* ignore */
      }
    }
  })();
}

export async function obterEstadoAgente(mensagem?: string): Promise<EstadoAgentePublico> {
  return enfileirarMutacao(() => {
    const p = carregarPartidaSync();
    // NÃO espera Stockfish — só agenda se faltar resposta da CPU
    if (p.status === 'em andamento') {
      try {
        const jogo = reconstruirJogo(p);
        if (jogo.turn() !== p.humanColor && !p.cpuBusy) {
          p.cpuBusy = true;
          persistirSync(p);
        }
      } catch {
        /* reparar já rodou no load */
      }
    }
    const estado = estadoPublico(p, mensagem);
    // agenda fora do caminho crítico de resposta (microtask)
    queueMicrotask(() => agendarCpuSeNecessario());
    return estado;
  });
}

export async function novaPartidaAgente(
  versionRaw: unknown,
  humanColor?: Color,
  nivel?: NivelClassico
): Promise<ResultadoAcaoAgente> {
  return enfileirarMutacao(() => {
    const p = carregarPartidaSync();
    const erroVer = checarVersao(p, versionRaw);
    if (erroVer) return { ok: false, estado: estadoPublico(p, erroVer), erro: erroVer };

    const cor = humanColor ?? p.humanColor;
    const niv = nivel ?? p.nivel;
    const nova = novaPartida(cor, niv);
    nova.version = p.version + 1;
    // Se humano é pretas, CPU joga primeiro em background
    if (cor === 'b') {
      nova.cpuBusy = true;
    }
    persistirSync(nova);
    const estado = estadoPublico(nova);
    queueMicrotask(() => agendarCpuSeNecessario());
    return { ok: true, estado, processando: nova.cpuBusy };
  });
}

export async function definirCorAgente(versionRaw: unknown, cor: Color): Promise<ResultadoAcaoAgente> {
  return novaPartidaAgente(versionRaw, cor);
}

export async function definirNivelAgente(versionRaw: unknown, nivelRaw: string): Promise<ResultadoAcaoAgente> {
  return enfileirarMutacao(() => {
    const p = carregarPartidaSync();
    const erroVer = checarVersao(p, versionRaw);
    if (erroVer) return { ok: false, estado: estadoPublico(p, erroVer), erro: erroVer };
    if (p.cpuBusy) {
      const erro = 'Aguarde a CPU terminar o lance antes de mudar o nível.';
      return { ok: false, estado: estadoPublico(p, erro), erro };
    }
    p.nivel = normalizarNivel(nivelRaw);
    p.version += 1;
    persistirSync(p);
    return { ok: true, estado: estadoPublico(p, `Nível da CPU: ${p.nivel}`) };
  });
}

export async function desistirAgente(versionRaw: unknown): Promise<ResultadoAcaoAgente> {
  return enfileirarMutacao(() => {
    const p = carregarPartidaSync();
    const erroVer = checarVersao(p, versionRaw);
    if (erroVer) return { ok: false, estado: estadoPublico(p, erroVer), erro: erroVer };
    if (p.status !== 'em andamento' && !p.cpuBusy) {
      const erro = 'A partida já está encerrada.';
      return { ok: false, estado: estadoPublico(p, erro), erro };
    }
    p.status = 'abandonada';
    p.cpuBusy = false;
    p.resultado = `Abandono — vitória da CPU (${corPublica(p.humanColor === 'w' ? 'b' : 'w')})`;
    p.version += 1;
    persistirSync(p);
    return { ok: true, estado: estadoPublico(p) };
  });
}

export async function voltarLanceAgente(versionRaw: unknown): Promise<ResultadoAcaoAgente> {
  return enfileirarMutacao(() => {
    const p = carregarPartidaSync();
    const erroVer = checarVersao(p, versionRaw);
    if (erroVer) return { ok: false, estado: estadoPublico(p, erroVer), erro: erroVer };
    if (p.cpuBusy) {
      const erro = 'Aguarde a CPU terminar antes de desfazer.';
      return { ok: false, estado: estadoPublico(p, erro), erro };
    }
    if (p.lancesUci.length === 0) {
      const erro = 'Não há lances para desfazer.';
      return { ok: false, estado: estadoPublico(p, erro), erro };
    }

    const removidos: string[] = [];
    const ultimo = p.lancesUci[p.lancesUci.length - 1];
    if (ultimo === p.lastCpuMove && p.lancesUci.length >= 1) {
      removidos.push(p.lancesUci.pop()!);
      if (p.lancesUci.length > 0) removidos.push(p.lancesUci.pop()!);
    } else {
      removidos.push(p.lancesUci.pop()!);
    }

    recalcularUltimos(p);
    p.status = 'em andamento';
    p.resultado = null;
    p.cpuBusy = false;
    p.cpuErro = null;
    try {
      avaliarTermino(reconstruirJogo(p), p);
    } catch {
      /* ignore */
    }
    p.version += 1;
    persistirSync(p);
    return { ok: true, estado: estadoPublico(p, `Desfeitos: ${removidos.join(', ')}`) };
  });
}

/**
 * Aceita o lance humano de imediato, persiste e agenda a CPU em background.
 * Não espera o Stockfish — resposta rápida (evita 502 do proxy).
 */
export async function moverAgente(uciRaw: string, versionRaw: unknown): Promise<ResultadoAcaoAgente> {
  const resultado = await enfileirarMutacao(() => {
    const p = carregarPartidaSync();
    const erroVer = checarVersao(p, versionRaw);
    if (erroVer) return { ok: false as const, estado: estadoPublico(p, erroVer), erro: erroVer };

    if (p.cpuBusy) {
      const erro = 'CPU ainda está pensando. Atualize a página e aguarde sua vez.';
      return { ok: false as const, estado: estadoPublico(p, erro), erro };
    }

    if (p.status !== 'em andamento') {
      const erro = `Partida encerrada (${p.status}). ${p.resultado ?? ''}`.trim();
      return { ok: false as const, estado: estadoPublico(p, erro), erro };
    }

    const uci = (uciRaw || '').toLowerCase().trim();
    if (!UCI_RE.test(uci)) {
      const erro = `Formato UCI inválido: ${uciRaw}`;
      return { ok: false as const, estado: estadoPublico(p, erro), erro };
    }

    let jogo: Chess;
    try {
      jogo = reconstruirJogo(p);
    } catch (erro) {
      const msg = erro instanceof Error ? erro.message : 'Histórico inválido';
      return { ok: false as const, estado: estadoPublico(p, msg), erro: msg };
    }

    if (jogo.turn() !== p.humanColor) {
      p.cpuBusy = true;
      persistirSync(p);
      queueMicrotask(() => agendarCpuSeNecessario());
      const erro = 'Ainda não é a vez do humano (CPU a jogar). Atualize em instantes.';
      return { ok: false as const, estado: estadoPublico(p, erro), erro };
    }

    const legais = lancesLegais(jogo);
    if (!legais.some((l) => l.uci === uci)) {
      const erro = `Lance ilegal: ${uci}`;
      return { ok: false as const, estado: estadoPublico(p, erro), erro };
    }

    aplicarUci(jogo, uci);
    p.lancesUci.push(uci);
    p.lastHumanMove = uci;
    p.cpuErro = null;
    avaliarTermino(jogo, p);

    const precisaCpu = p.status === 'em andamento';
    if (precisaCpu) p.cpuBusy = true;

    // Incrementa versão e PERSISTE o lance humano ANTES da CPU
    p.version += 1;
    persistirSync(p);

    const estado = estadoPublico(p);
    return { ok: true as const, estado, processando: precisaCpu };
  });

  if (resultado.ok && resultado.processando) {
    queueMicrotask(() => agendarCpuSeNecessario());
  }
  return resultado;
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function basePath(token: string): string {
  return `/agent/${encodeURIComponent(token)}`;
}

function link(href: string, texto: string): string {
  return `<a href="${esc(href)}">${esc(texto)}</a>`;
}

function tabuleiroAscii(fen: string): string {
  const jogo = new Chess(fen);
  const board = jogo.board();
  const linhas: string[] = ['  +-----------------+'];
  for (let r = 0; r < 8; r++) {
    const fileira = 8 - r;
    let linha = `${fileira} |`;
    for (let c = 0; c < 8; c++) {
      const peca = board[r][c];
      if (!peca) linha += ' .';
      else {
        const mapa: Record<string, string> = {
          wp: 'P', wr: 'R', wn: 'N', wb: 'B', wq: 'Q', wk: 'K',
          bp: 'p', br: 'r', bn: 'n', bb: 'b', bq: 'q', bk: 'k'
        };
        linha += ` ${mapa[peca.color + peca.type] ?? '?'}`;
      }
    }
    linha += ' |';
    linhas.push(linha);
  }
  linhas.push('  +-----------------+');
  linhas.push('    a b c d e f g h');
  return linhas.join('\n');
}

const UNICODE_PECAS: Record<string, string> = {
  wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙',
  bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟'
};

function tabuleiroHtmlVisual(fen: string, ultimaUci?: string | null): string {
  const jogo = new Chess(fen);
  const board = jogo.board();
  const de = ultimaUci && ultimaUci.length >= 4 ? ultimaUci.slice(0, 2) : '';
  const para = ultimaUci && ultimaUci.length >= 4 ? ultimaUci.slice(2, 4) : '';
  const celulas: string[] = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const fileira = 8 - r;
      const arquivo = String.fromCharCode(97 + c);
      const casa = `${arquivo}${fileira}`;
      const clara = (r + c) % 2 === 0;
      const peca = board[r][c];
      const glifo = peca ? UNICODE_PECAS[peca.color + peca.type] ?? '' : '';
      const ultima = casa === de || casa === para ? ' ultima' : '';
      const labelArq = r === 7 ? `<span class="arq">${arquivo}</span>` : '';
      const labelFil = c === 0 ? `<span class="fil">${fileira}</span>` : '';
      celulas.push(
        `<div class="sq ${clara ? 'clara' : 'escura'}${ultima}" data-casa="${casa}">${labelFil}${labelArq}<span class="pc ${peca?.color === 'w' ? 'br' : 'pr'}">${glifo}</span></div>`
      );
    }
  }
  return `<div class="board" role="img" aria-label="Tabuleiro">${celulas.join('')}</div>`;
}

export function renderizarHtmlLive(token: string, estado: EstadoAgentePublico): string {
  const base = basePath(token);
  const ultima = estado.lastCpuMove || estado.lastHumanMove;
  const board = tabuleiroHtmlVisual(estado.fen, ultima);
  const corH = estado.humanColor === 'white' ? 'brancas' : 'pretas';
  const vez = estado.turn === 'white' ? 'brancas' : 'pretas';
  const refresh = estado.processing ? '1' : '2';
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta http-equiv="Cache-Control" content="no-store, no-cache, must-revalidate">
<meta http-equiv="refresh" content="${refresh}">
<title>Ao vivo · ${esc(estado.gameId)} · v${estado.version}</title>
<style>
  :root{--clara:#c7aa79;--escura:#62442e;--fundo:#15120f;--texto:#f2eadb;--suave:#bcb09d;--latao:#e2c887;--linha:rgba(226,200,135,.2)}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 40% 30%,rgba(199,162,96,.1),transparent 50%),var(--fundo);color:var(--texto);font-family:Georgia,"Times New Roman",serif}
  header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid var(--linha);background:rgba(17,14,11,.75);backdrop-filter:blur(10px);position:sticky;top:0;z-index:5}
  header h1{margin:0;font-size:1.05rem;font-weight:normal;letter-spacing:.04em}
  header .meta{color:var(--suave);font-size:.85rem;font-family:ui-monospace,Consolas,monospace}
  .vivo{display:inline-flex;align-items:center;gap:8px;color:#8fd99a;font-size:.78rem;letter-spacing:.08em;text-transform:uppercase}
  .vivo.pensando{color:#e2c887}
  .vivo i{width:9px;height:9px;border-radius:50%;background:#6bce7a;box-shadow:0 0 0 3px rgba(107,206,122,.2);animation:p 1.2s ease-in-out infinite}
  .vivo.pensando i{background:#e2c887}
  @keyframes p{50%{opacity:.4}}
  a{color:var(--latao)}
  main{max-width:920px;margin:0 auto;padding:18px 16px 40px;display:grid;gap:18px}
  @media(min-width:800px){main{grid-template-columns:minmax(280px,1fr) 280px;align-items:start}}
  .board{width:min(100%,72vh,640px);margin:0 auto;aspect-ratio:1;display:grid;grid-template-columns:repeat(8,1fr);grid-template-rows:repeat(8,1fr);border:6px solid #3a2719;box-shadow:0 24px 50px rgba(0,0,0,.5),inset 0 0 0 3px #9a7143}
  .sq{position:relative;display:grid;place-items:center;user-select:none}
  .sq.clara{background:linear-gradient(135deg,#d1b785,#c7aa79)}
  .sq.escura{background:linear-gradient(135deg,#62442e,#533923)}
  .sq.ultima{box-shadow:inset 0 0 0 3px rgba(227,196,117,.75);background-image:linear-gradient(rgba(211,170,77,.35),rgba(211,170,77,.35))}
  .pc{font-size:clamp(1.5rem,7.2vw,3.4rem);line-height:1;filter:drop-shadow(0 2px 2px rgba(0,0,0,.35))}
  .pc.br{color:#fff8e8;text-shadow:0 1px 0 #0006}
  .pc.pr{color:#1a1410;text-shadow:0 1px 0 #fff3}
  .arq{position:absolute;right:3px;bottom:1px;font:600 .55rem ui-monospace,monospace;opacity:.55}
  .fil{position:absolute;left:3px;top:2px;font:600 .55rem ui-monospace,monospace;opacity:.55}
  .sq.clara .arq,.sq.clara .fil{color:#4a3220}
  .sq.escura .arq,.sq.escura .fil{color:#e8d5b0}
  aside{border:1px solid var(--linha);background:rgba(0,0,0,.22);padding:14px 16px}
  aside h2{margin:0 0 10px;font-size:1rem;color:var(--latao);font-weight:normal;letter-spacing:.12em;text-transform:uppercase}
  aside dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:6px 12px;font-size:.9rem}
  aside dt{color:var(--suave)} aside dd{margin:0;font-family:ui-monospace,Consolas,monospace}
  pre{margin:12px 0 0;padding:10px;background:rgba(0,0,0,.28);border:1px solid var(--linha);white-space:pre-wrap;word-break:break-word;font-size:.72rem;line-height:1.4;max-height:220px;overflow:auto}
  .nav{display:flex;flex-wrap:wrap;gap:12px;font-size:.9rem}
  .banner{padding:10px 14px;border:1px solid #a60;background:#3a2200;margin-bottom:12px}
</style>
</head>
<body>
<header>
  <div>
    <h1>Tabuleiro ao vivo</h1>
    <div class="meta">partida ${esc(estado.gameId)} · versão ${estado.version}</div>
  </div>
  <div class="vivo${estado.processing ? ' pensando' : ''}"><i></i> ${estado.processing ? 'CPU pensando…' : 'ao vivo'} · refresh ${refresh}s</div>
</header>
<main>
  <div>
    ${estado.processing ? '<div class="banner"><strong>CPU calculando</strong> — a página atualiza sozinha.</div>' : ''}
    ${board}
    <div class="nav" style="margin-top:14px">
      ${link(`${base}/live`, 'Atualizar agora')}
      ${link(base, 'Controle do agente')}
      ${link(`/acompanhar/${encodeURIComponent(token)}`, 'Interface gráfica')}
    </div>
  </div>
  <aside>
    <h2>Estado</h2>
    <dl>
      <dt>Status</dt><dd>${esc(estado.status)}</dd>
      <dt>Processando</dt><dd>${estado.processing ? 'sim' : 'não'}</dd>
      <dt>Humano</dt><dd>${esc(corH)}</dd>
      <dt>Vez</dt><dd>${esc(vez)}</dd>
      <dt>Nível CPU</dt><dd>${esc(estado.nivel)}</dd>
      <dt>Xeque</dt><dd>${estado.inCheck ? 'sim' : 'não'}</dd>
      <dt>Humano</dt><dd>${esc(estado.lastHumanMove ?? '—')}</dd>
      <dt>CPU</dt><dd>${esc(estado.lastCpuMove ?? '—')}</dd>
      <dt>Resultado</dt><dd>${esc(estado.resultado ?? '—')}</dd>
    </dl>
    <pre>${esc(estado.fen)}</pre>
    <pre>${esc(estado.pgn)}</pre>
  </aside>
</main>
<script>
(function(){
  var v=${JSON.stringify(estado.version)};
  var proc=${JSON.stringify(estado.processing)};
  var t=${JSON.stringify(token)};
  function tick(){
    fetch('/api/agent/'+encodeURIComponent(t),{headers:{Accept:'application/json'},cache:'no-store'})
      .then(function(r){return r.json();})
      .then(function(e){
        if(!e)return;
        if(e.version!==v || Boolean(e.processing)!==proc) location.reload();
      })
      .catch(function(){});
  }
  setInterval(tick, proc ? 600 : 1200);
})();
</script>
</body>
</html>`;
}

export function renderizarHtmlAgente(token: string, estado: EstadoAgentePublico): string {
  const base = basePath(token);
  const v = estado.version;
  const json = JSON.stringify(
    {
      gameId: estado.gameId,
      version: estado.version,
      humanColor: estado.humanColor,
      turn: estado.turn,
      status: estado.status,
      processing: estado.processing,
      fen: estado.fen,
      pgn: estado.pgn,
      lastCpuMove: estado.lastCpuMove,
      lastHumanMove: estado.lastHumanMove,
      nivel: estado.nivel,
      inCheck: estado.inCheck,
      resultado: estado.resultado,
      serverTime: estado.serverTime,
      atualizadaEm: estado.atualizadaEm,
      legalMoves: estado.legalMoves
    },
    null,
    2
  );

  const linksLances = estado.processing
    ? '<li><em>CPU pensando… aguarde (página atualiza sozinha).</em></li>'
    : estado.legalMoves.length
      ? estado.legalMoves
          .map((m) => {
            const href = `${base}/move/${encodeURIComponent(m.uci)}?version=${v}`;
            return `<li>${link(href, `${m.san} — ${m.uci}`)}</li>`;
          })
          .join('\n')
      : '<li><em>(nenhum lance legal — não é sua vez ou partida encerrada)</em></li>';

  const linksNivel = NIVEIS.map((n) => {
    const href = `${base}/level/${encodeURIComponent(n)}?version=${v}`;
    const marca = n === estado.nivel ? ' ← atual' : '';
    return `<li>${link(href, `Nível ${n}${marca}`)}</li>`;
  }).join('\n');

  const mensagem = estado.mensagem
    ? `<p class="msg"><strong>AVISO:</strong> ${esc(estado.mensagem)}</p>`
    : '';

  const resultado = estado.resultado
    ? `RESULTADO: ${estado.resultado}`
    : estado.inCheck
      ? 'XEQUE: sim'
      : 'XEQUE: não';

  const metaRefresh = estado.processing
    ? '<meta http-equiv="refresh" content="1">'
    : '';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
${metaRefresh}
<title>PARTIDA ${esc(estado.gameId)} · v${estado.version} · ${esc(estado.status)}</title>
<style>
  body{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:#111;color:#e8e8e8;margin:1.5rem;line-height:1.45;max-width:52rem}
  a{color:#7ec8ff}
  a:visited{color:#b39ddb}
  h1{font-size:1.1rem;font-weight:600;color:#fff}
  h2{font-size:0.95rem;margin-top:1.4rem;color:#bbb}
  pre{background:#1c1c1c;border:1px solid #333;padding:0.9rem;overflow:auto;white-space:pre-wrap;word-break:break-word}
  ul{list-style:none;padding:0;columns:2;column-gap:1.5rem}
  li{break-inside:avoid;margin:0.25rem 0}
  .msg{background:#3a2200;border:1px solid #a60;padding:0.6rem 0.8rem}
  .ctrl a{margin-right:1rem;display:inline-block;margin-bottom:0.4rem}
  .meta{color:#9a9a9a;font-size:0.85rem}
  nav.ctrl{margin:1rem 0;padding:0.8rem;background:#1a1a1a;border:1px solid #333}
  .proc{background:#1a2a1a;border:1px solid #3a6;padding:0.6rem 0.8rem;margin:0.8rem 0}
  .idbox{background:#0d2818;border:2px solid #3d8;padding:0.85rem 1rem;margin:0.8rem 0;font-size:1.05rem}
  .idbox strong{color:#8f8;font-size:1.25rem;letter-spacing:.04em}
</style>
</head>
<body>
<h1>Controle remoto · agente (sem JavaScript)</h1>
<div class="idbox">
  PARTIDA ATIVA: <strong id="game-id">${esc(estado.gameId)}</strong><br>
  VERSÃO: <strong>${estado.version}</strong> · NÍVEL: <strong>${esc(estado.nivel)}</strong> · STATUS: <strong>${esc(estado.status)}</strong><br>
  SERVIDOR: ${esc(estado.serverTime)}
</div>
${mensagem}
${estado.processing ? '<p class="proc"><strong>STATUS:</strong> CPU pensando… Esta página recarrega sozinha a cada 1s.</p>' : ''}
<pre id="game-state">${esc(json)}</pre>

<pre>
PARTIDA: ${esc(estado.gameId)}
VERSÃO: ${estado.version}
STATUS: ${esc(estado.status)}
PROCESSANDO: ${estado.processing ? 'sim' : 'não'}
MINHA COR: ${esc(estado.humanColor === 'white' ? 'brancas' : 'pretas')}
VEZ: ${esc(estado.turn === 'white' ? 'brancas' : 'pretas')}
NÍVEL CPU: ${esc(estado.nivel)}
SERVER TIME: ${esc(estado.serverTime)}
${esc(resultado)}

FEN:
${esc(estado.fen)}

PGN:
${esc(estado.pgn)}

ÚLTIMO LANCE HUMANO: ${esc(estado.lastHumanMove ?? '[nenhum]')}
ÚLTIMO LANCE CPU: ${esc(estado.lastCpuMove ?? '[nenhum]')}

TABULEIRO:
${esc(tabuleiroAscii(estado.fen))}
</pre>

<nav class="ctrl">
  <strong>Controles</strong><br>
  ${link(`${base}/new?version=${v}`, 'Nova partida')}
  ${link(`${base}/color/white?version=${v}`, 'Jogar de brancas')}
  ${link(`${base}/color/black?version=${v}`, 'Jogar de pretas')}
  ${link(`${base}/resign?version=${v}`, 'Desistir')}
  ${link(`${base}/undo?version=${v}`, 'Voltar lance')}
  ${link(`${base}/live`, '▶ Tabuleiro ao vivo')}
  ${link(`/acompanhar/${encodeURIComponent(token)}`, 'Interface gráfica React')}
  ${link(base, 'Atualizar')}
</nav>

<h2>LANCES LEGAIS</h2>
<ul>
${linksLances}
</ul>

<h2>NÍVEL DA CPU</h2>
<ul>
${linksNivel}
</ul>

<p class="meta">Cada ação usa version=${v}. O lance humano é gravado na hora; a CPU responde em background (sem travar o proxy).</p>
</body>
</html>`;
}

export const CABECALHOS_AGENT = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
  'Content-Type': 'text/html; charset=utf-8'
} as const;

export function cabecalhosJsonAgent(): Record<string, string> {
  return {
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Pragma: 'no-cache',
    Expires: '0',
    'Content-Type': 'application/json; charset=utf-8'
  };
}

export function forcarPartidaAgente(
  parcial: Partial<PartidaAgenteInterna> & { lancesUci?: string[]; fenBase?: string }
): EstadoAgentePublico {
  const base = novaPartida(parcial.humanColor ?? 'w', parcial.nivel ?? '1200');
  const p: PartidaAgenteInterna = {
    ...base,
    ...parcial,
    fenBase: parcial.fenBase,
    lancesUci: parcial.lancesUci ?? base.lancesUci,
    gameId: parcial.gameId ?? base.gameId,
    version: parcial.version ?? 0,
    cpuBusy: parcial.cpuBusy ?? false,
    cpuErro: parcial.cpuErro ?? null
  };
  try {
    const jogo = reconstruirJogo(p);
    if (p.status === 'em andamento') avaliarTermino(jogo, p);
  } catch {
    /* leave as-is for tests that only check sanitization */
  }
  persistirSync(p);
  return estadoPublico(p);
}

/** Força reinício limpo da partida (admin/ops) sem version check. */
export function reiniciarPartidaAgenteForcado(opts?: {
  humanColor?: Color;
  nivel?: NivelClassico;
}): EstadoAgentePublico {
  const atual = existsSync(arquivoPartidaPath) ? carregarPartidaSync() : novaPartida();
  const nova = novaPartida(opts?.humanColor ?? atual.humanColor, opts?.nivel ?? atual.nivel);
  nova.version = atual.version + 1;
  persistirSync(nova);
  queueMicrotask(() => agendarCpuSeNecessario());
  return estadoPublico(nova);
}

export function niveisAgente(): NivelClassico[] {
  return [...NIVEIS];
}
