import type { NivelClassico } from '../types';
import { CATALOGO_NIVEIS, escolherJogadaFraca, metaNivel } from './niveis';

export interface PedidoMotor {
  fen: string;
  nivel: NivelClassico;
  signal?: AbortSignal;
}

interface PerfilNivel {
  /** Força limitada (elo). */
  limitarForca: boolean;
  elo: number;
  skill: number;
  /** Tempo de pensamento em ms. */
  movetime: number;
  /** Hash em MB. */
  hash: number;
  /** Timeout da promessa (ms). */
  timeout: number;
  /** MultiPV para níveis abaixo do mínimo UCI (~1320). */
  multiPvFraco: number;
}

/**
 * Perfis Stockfish 18 — catálogo Elo 800→máximo.
 * Multi-thread + Hash faz mais com menos movetime do que 8 s single-thread.
 */
export const PERFIS_STOCKFISH: Record<NivelClassico, PerfilNivel> = Object.fromEntries(
  CATALOGO_NIVEIS.map((n) => [
    n.id,
    {
      limitarForca: n.limitarForca,
      elo: n.elo ?? 3190,
      skill: n.skill,
      movetime: n.movetime,
      hash: n.hash,
      timeout: n.timeout,
      multiPvFraco: n.multiPvFraco
    }
  ])
) as Record<NivelClassico, PerfilNivel>;

/** Teto de threads no WASM (multi-thread). */
export const THREADS_STOCKFISH_MAX = 32;

type EstadoLinha = (linha: string) => void;

function suporteMultiThread(): boolean {
  try {
    return typeof SharedArrayBuffer !== 'undefined' && typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  } catch {
    return false;
  }
}

function caminhosPreferidos(): string[] {
  const base = `${import.meta.env.BASE_URL}stockfish/`.replace(/\/{2,}/g, '/');
  if (suporteMultiThread()) {
    return [`${base}stockfish-18.js`, `${base}stockfish-18-single.js`, `${base}stockfish-18-lite-single.js`];
  }
  return [`${base}stockfish-18-single.js`, `${base}stockfish-18-lite-single.js`];
}

function parseBestmove(linha: string): string | null {
  const m = /^bestmove\s+([a-h][1-8][a-h][1-8][qrbn]?)/i.exec(linha.trim());
  return m?.[1]?.toLowerCase() ?? null;
}

class MotorStockfish {
  private worker: Worker | null = null;
  private caminho = '';
  private ouvintes = new Set<EstadoLinha>();
  private pronto = false;
  private fila: Promise<void> = Promise.resolve();
  private multi = false;
  private nivelConfigurado: NivelClassico | null = null;
  private partidaNova = true;

  get enginePath(): string {
    return this.caminho;
  }

  get multiThread(): boolean {
    return this.multi;
  }

  private emitir(linha: string) {
    for (const ouvinte of this.ouvintes) ouvinte(linha);
  }

  private async carregarWorker(caminho: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(caminho);
      } catch (erro) {
        reject(erro instanceof Error ? erro : new Error(String(erro)));
        return;
      }

      const limpar = () => {
        worker.removeEventListener('message', aoMensagem);
        worker.removeEventListener('error', aoErro);
      };

      const aoErro = (evento: ErrorEvent) => {
        limpar();
        try {
          worker.terminate();
        } catch {
          /* ignore */
        }
        reject(new Error(evento.message || `Falha ao carregar ${caminho}`));
      };

      const aoMensagem = (evento: MessageEvent<string>) => {
        const texto = typeof evento.data === 'string' ? evento.data : String(evento.data ?? '');
        for (const linha of texto.split(/\r?\n/)) {
          if (!linha) continue;
          this.emitir(linha);
          if (linha === 'uciok') {
            limpar();
            this.worker = worker;
            this.caminho = caminho;
            this.multi = caminho.includes('stockfish-18.js') && !caminho.includes('single') && !caminho.includes('lite');
            worker.addEventListener('message', (e: MessageEvent<string>) => {
              const bloco = typeof e.data === 'string' ? e.data : String(e.data ?? '');
              for (const l of bloco.split(/\r?\n/)) if (l) this.emitir(l);
            });
            worker.addEventListener('error', (e) => console.error('[stockfish]', e.message));
            resolve();
          }
        }
      };

      worker.addEventListener('message', aoMensagem);
      worker.addEventListener('error', aoErro);
      worker.postMessage('uci');

      window.setTimeout(() => {
        if (this.worker === worker) return;
        limpar();
        try {
          worker.terminate();
        } catch {
          /* ignore */
        }
        reject(new Error(`Tempo esgotado ao iniciar ${caminho}`));
      }, 60_000);
    });
  }

  private enviar(cmd: string) {
    if (!this.worker) throw new Error('Stockfish não está carregado.');
    this.worker.postMessage(cmd);
  }

  /** Inscreve um ouvinte de linhas UCI; devolve função para remover. */
  private ouvir(fn: EstadoLinha): () => void {
    this.ouvintes.add(fn);
    return () => {
      this.ouvintes.delete(fn);
    };
  }

  private esperar(predicado: (linha: string) => boolean, timeoutMs: number, signal?: AbortSignal): Promise<string> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Abortado', 'AbortError'));
        return;
      }

      let finalizado = false;
      const limpar = () => {
        if (finalizado) return;
        finalizado = true;
        this.ouvintes.delete(ouvir);
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', aoAbort);
      };

      const aoAbort = () => {
        limpar();
        try {
          this.enviar('stop');
        } catch {
          /* ignore */
        }
        reject(new DOMException('Abortado', 'AbortError'));
      };

      const ouvir: EstadoLinha = (linha) => {
        if (predicado(linha)) {
          limpar();
          resolve(linha);
        }
      };

      const timer = window.setTimeout(() => {
        limpar();
        try {
          this.enviar('stop');
        } catch {
          /* ignore */
        }
        reject(new Error('O Stockfish demorou demais para responder.'));
      }, timeoutMs);

      this.ouvintes.add(ouvir);
      signal?.addEventListener('abort', aoAbort, { once: true });
    });
  }

  private async isReady(timeoutMs = 15_000, signal?: AbortSignal) {
    const espera = this.esperar((l) => l === 'readyok', timeoutMs, signal);
    this.enviar('isready');
    await espera;
  }

  async iniciar(): Promise<void> {
    if (this.pronto && this.worker) return;

    const erros: string[] = [];
    for (const caminho of caminhosPreferidos()) {
      try {
        await this.carregarWorker(caminho);
        await this.isReady(30_000);
        this.pronto = true;
        return;
      } catch (erro) {
        erros.push(`${caminho}: ${erro instanceof Error ? erro.message : String(erro)}`);
        this.encerrar();
      }
    }
    throw new Error(`Não foi possível carregar o Stockfish.\n${erros.join('\n')}`);
  }

  private async configurar(nivel: NivelClassico, signal?: AbortSignal) {
    if (this.nivelConfigurado === nivel) return;
    const perfil = PERFIS_STOCKFISH[nivel];
    const cores =
      typeof navigator !== 'undefined' && navigator.hardwareConcurrency
        ? navigator.hardwareConcurrency
        : 4;
    const tetoThreads =
      nivel === 'maximo' || nivel === '2500' || nivel === '2200'
        ? THREADS_STOCKFISH_MAX
        : Math.min(THREADS_STOCKFISH_MAX, 16);
    const threads = this.multi ? Math.max(1, Math.min(cores, tetoThreads)) : 1;
    const hash = this.multi ? perfil.hash : Math.min(perfil.hash, 192);
    const multiPv = Math.max(1, perfil.multiPvFraco);
    // UCI_Elo mínimo típico do Stockfish ≈ 1320; abaixo disso usamos MultiPV fraco.
    const eloUci = Math.max(1320, Math.min(3190, perfil.elo));

    this.enviar(`setoption name Threads value ${threads}`);
    this.enviar(`setoption name Hash value ${hash}`);
    this.enviar(`setoption name Ponder value false`);
    this.enviar(`setoption name MultiPV value ${multiPv}`);
    this.enviar(`setoption name Move Overhead value 20`);
    this.enviar(`setoption name Skill Level value ${perfil.skill}`);
    this.enviar(`setoption name UCI_LimitStrength value ${perfil.limitarForca ? 'true' : 'false'}`);
    if (perfil.limitarForca) {
      this.enviar(`setoption name UCI_Elo value ${eloUci}`);
    }
    await this.isReady(15_000, signal);
    this.nivelConfigurado = nivel;
  }

  async jogar(pedido: PedidoMotor): Promise<string> {
    const tarefa = this.fila.then(() => this.jogarInterno(pedido));
    this.fila = tarefa.then(
      () => undefined,
      () => undefined
    );
    return tarefa;
  }

  private async jogarInterno(pedido: PedidoMotor): Promise<string> {
    await this.iniciar();
    const perfil = PERFIS_STOCKFISH[pedido.nivel];
    await this.configurar(pedido.nivel, pedido.signal);

    if (this.partidaNova) {
      this.enviar('ucinewgame');
      await this.isReady(10_000, pedido.signal);
      this.partidaNova = false;
    }
    this.enviar(`position fen ${pedido.fen}`);

    const multiPv = Math.max(1, perfil.multiPvFraco);
    const linhasPv: Array<{ ordem: number; jogada: string }> = [];
    const coletarPv = (linha: string) => {
      if (!linha.startsWith('info ') || !linha.includes(' pv ')) return;
      const tokens = linha.trim().split(/\s+/);
      const iPv = tokens.indexOf('pv');
      if (iPv < 0 || iPv + 1 >= tokens.length) return;
      const jogada = tokens[iPv + 1];
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(jogada)) return;
      const iMp = tokens.indexOf('multipv');
      const ordem = iMp >= 0 ? Number(tokens[iMp + 1]) || 1 : 1;
      const existente = linhasPv.findIndex((l) => l.ordem === ordem);
      if (existente >= 0) linhasPv[existente] = { ordem, jogada: jogada.toLowerCase() };
      else linhasPv.push({ ordem, jogada: jogada.toLowerCase() });
    };

    const remover = multiPv > 1 ? this.ouvir(coletarPv) : null;
    try {
      const espera = this.esperar((l) => l.startsWith('bestmove'), perfil.timeout, pedido.signal);
      this.enviar(`go movetime ${perfil.movetime}`);
      const linha = await espera;
      const best = parseBestmove(linha);
      if (multiPv > 1 && linhasPv.length > 0) {
        const fraca = escolherJogadaFraca(linhasPv, perfil.elo);
        if (fraca) return fraca;
      }
      if (!best || best === '0000') throw new Error('O Stockfish não encontrou uma jogada.');
      return best;
    } finally {
      remover?.();
    }
  }

  encerrar() {
    this.pronto = false;
    this.multi = false;
    this.caminho = '';
    this.nivelConfigurado = null;
    this.partidaNova = true;
    try {
      this.worker?.terminate();
    } catch {
      /* ignore */
    }
    this.worker = null;
    this.ouvintes.clear();
  }
}

let instancia: MotorStockfish | null = null;

export function obterMotorStockfish(): MotorStockfish {
  instancia ??= new MotorStockfish();
  return instancia;
}

export function encerrarMotorStockfish() {
  instancia?.encerrar();
  instancia = null;
}

/** Fallback minimax local (raso e rápido — só emergência se o SF falhar). */
export function solicitarMotorClassico(
  fen: string,
  nivel: NivelClassico,
  workerRef: { current: Worker | null }
): Promise<string> {
  // Profundidade baixa de propósito: depth 4 no minimax puro trava o browser e estourava o timeout.
  const meta = metaNivel(nivel);
  const perfil =
    !meta.limitarForca
      ? { profundidade: 2, aleatoriedade: 0 }
      : meta.elo !== null && meta.elo <= 400
        ? { profundidade: 1, aleatoriedade: 0.99 }
        : meta.elo !== null && meta.elo <= 1000
          ? { profundidade: 1, aleatoriedade: 0.95 }
          : meta.elo !== null && meta.elo <= 1400
            ? { profundidade: 1, aleatoriedade: 0.75 }
            : meta.elo !== null && meta.elo <= 1800
              ? { profundidade: 1, aleatoriedade: 0.45 }
              : meta.elo !== null && meta.elo <= 2200
                ? { profundidade: 2, aleatoriedade: 0.15 }
                : { profundidade: 2, aleatoriedade: 0.05 };

  return new Promise((resolve, reject) => {
    workerRef.current ??= new Worker(new URL('../workers/motorClassico.worker.ts', import.meta.url), {
      type: 'module'
    });
    const worker = workerRef.current;
    const id = crypto.randomUUID();
    const timer = window.setTimeout(() => {
      worker.removeEventListener('message', ouvir);
      reject(new Error('O motor de reserva demorou demais.'));
    }, 8_000);
    const ouvir = (evento: MessageEvent<{ id: string; jogada: string | null }>) => {
      if (evento.data.id !== id) return;
      window.clearTimeout(timer);
      worker.removeEventListener('message', ouvir);
      if (evento.data.jogada) resolve(evento.data.jogada);
      else reject(new Error('O motor de reserva não encontrou uma jogada.'));
    };
    worker.addEventListener('message', ouvir);
    worker.postMessage({ id, fen, profundidade: perfil.profundidade, aleatoriedade: perfil.aleatoriedade });
  });
}
