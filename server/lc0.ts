import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve as resolvePath } from 'node:path';
import { CATALOGO_NIVEIS } from '../src/lib/niveis';
import { linhaUci } from './fen';
import type { NivelClassico } from '../src/types';

export interface StatusLc0 {
  disponivel: boolean;
  motivo?: string;
  caminho?: string;
  rede?: string;
  backend?: string;
  versao?: string;
  /** local = binário nesta máquina; remoto = worker via Tailscale/HTTP */
  origem?: 'local' | 'remoto';
  remotoUrl?: string;
}

/** URL do worker Leela (ex.: http://100.x.x.x:3010). Vazio = tenta Lc0 local. */
export function urlRemotoLc0(): string {
  // Worker GPU nunca aponta para si mesmo.
  if (process.env.LC0_WORKER === '1' || process.env.LC0_FORCAR_LOCAL === 'true') return '';
  const url = process.env.LC0_REMOTO_URL?.trim() || process.env.LC0_REMOTE_URL?.trim() || '';
  return url.replace(/\/+$/, '');
}

function tokenRemotoLc0(): string {
  return process.env.LC0_REMOTO_TOKEN?.trim() || process.env.LC0_WORKER_TOKEN?.trim() || '';
}

/** Prazo do /saude remoto: se o Tailscale cair, a tela de motores não pode ficar pendurada. */
const PRAZO_SAUDE_REMOTA_MS = 3_000;
/** Prazo de uma jogada remota: o worker desiste em 90 s no nível máximo; 10 s a mais para a rede. */
const PRAZO_JOGADA_REMOTA_MS = 100_000;
/** Resultado do /saude reaproveitado por este tempo, para não bater no worker a cada pedido. */
const CACHE_SAUDE_REMOTA_MS = 5_000;

async function fetchRemoto<T>(
  path: string,
  init: RequestInit & { signal?: AbortSignal } = {},
  prazoMs = PRAZO_JOGADA_REMOTA_MS
): Promise<T> {
  const base = urlRemotoLc0();
  if (!base) throw new Error('LC0_REMOTO_URL não configurada.');
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init?.headers as Record<string, string> | undefined)
  };
  const token = tokenRemotoLc0();
  if (token) headers['x-lc0-token'] = token;
  if (init?.body) headers['Content-Type'] = 'application/json';
  const prazo = AbortSignal.timeout(prazoMs);
  const signal = init.signal ? AbortSignal.any([init.signal, prazo]) : prazo;
  let res: globalThis.Response;
  try {
    res = await fetch(`${base}${path}`, { ...init, headers, signal });
  } catch (erro) {
    if (prazo.aborted) throw new Error(`Worker Leela não respondeu em ${Math.round(prazoMs / 1000)} s.`);
    throw erro;
  }
  const dados = (await res.json().catch(() => ({ mensagem: 'Resposta inválida do worker Leela.' }))) as T & {
    mensagem?: string;
  };
  if (!res.ok) throw new Error(dados.mensagem || `Worker Leela HTTP ${res.status}`);
  return dados;
}

export interface PedidoLc0 {
  fen: string;
  nivel: NivelClassico;
  /** Tempo restante no relógio da partida (ms). Se > 0, limita o movetime como o SF. */
  tempoDisponivelMs?: number;
  signal?: AbortSignal;
}

/** Mesma política do Stockfish: no máximo 8% do relógio restante, piso 80 ms. */
export function movetimeComRelogio(perfilMs: number, tempoDisponivelMs?: number): number {
  if (typeof tempoDisponivelMs !== 'number' || tempoDisponivelMs <= 0) return perfilMs;
  return Math.max(80, Math.min(perfilMs, Math.floor(tempoDisponivelMs * 0.08)));
}

/**
 * movetime (ms) por nível — alinhado ao Stockfish rápido no browser.
 * Na 5090, 2–3 s já é monstruoso; 12 s só alongava a partida sem mudar o resultado vs humano.
 */
export const PERFIS_LC0: Record<NivelClassico, { movetime: number; timeout: number }> = Object.fromEntries(
  CATALOGO_NIVEIS.map((n) => [
    n.id,
    {
      movetime: n.id === 'maximo' ? 12_000 : Math.max(80, Math.round(n.movetime * 1.2)),
      timeout: n.id === 'maximo' ? 90_000 : Math.max(15_000, n.timeout + 5_000)
    }
  ])
) as Record<NivelClassico, { movetime: number; timeout: number }>;

function envPath(nome: string, padrao: string): string {
  const valor = process.env[nome]?.trim();
  return valor ? resolvePath(valor) : resolvePath(process.cwd(), padrao);
}

function descobrirCaminhos() {
  const caminho = envPath('LC0_CAMINHO', 'motores/lc0/lc0.exe');
  const redeEnv = process.env.LC0_REDES?.trim();
  const candidatosRede = [
    redeEnv ? resolvePath(redeEnv) : '',
    resolvePath(process.cwd(), 'motores/redes/bt4-it332.pb.gz'),
    resolvePath(process.cwd(), 'motores/redes/bt4.pb.gz'),
    resolvePath(process.cwd(), 'motores/redes/bt3.pb.gz'),
    resolvePath(process.cwd(), 'motores/redes/rede.pb.gz'),
    resolvePath(process.cwd(), 'motores/lc0')
  ].filter(Boolean);

  let rede = '';
  for (const c of candidatosRede) {
    if (c.endsWith('.pb.gz') || c.endsWith('.pb')) {
      if (existsSync(c)) {
        rede = c;
        break;
      }
    } else if (existsSync(c)) {
      // pasta: deixa o lc0 escolher a rede mais recente no diretório
      rede = c;
      break;
    }
  }

  const backend = (process.env.LC0_BACKEND || 'cuda-auto').trim();
  const ativo = process.env.LC0_ATIVO !== 'false';
  return { caminho, rede, backend, ativo };
}

function parseBestmove(linha: string): string | null {
  const m = /^bestmove\s+([a-h][1-8][a-h][1-8][qrbn]?)/i.exec(linha.trim());
  return m?.[1]?.toLowerCase() ?? null;
}

class MotorLc0 {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = '';
  private ouvintes = new Set<(linha: string) => void>();
  private fila: Promise<void> = Promise.resolve();
  private pronto = false;
  private versao = '';
  private config = descobrirCaminhos();
  private statusRemotoCache: { em: number; valor: StatusLc0 } | null = null;

  get ehRemoto(): boolean {
    return Boolean(urlRemotoLc0());
  }

  status(): StatusLc0 {
    this.config = descobrirCaminhos();
    if (!this.config.ativo) {
      return { disponivel: false, motivo: 'Lc0 desativado (LC0_ATIVO=false).' };
    }

    const remoto = urlRemotoLc0();
    if (remoto) {
      // Snapshot síncrono: cache do último ping; disponibilidade real é atualizada em statusAsync/jogar.
      if (this.statusRemotoCache && Date.now() - this.statusRemotoCache.em < 15_000) {
        return this.statusRemotoCache.valor;
      }
      return {
        disponivel: true,
        origem: 'remoto',
        remotoUrl: remoto,
        caminho: remoto,
        backend: `remoto@${remoto}`,
        rede: 'worker-gpu',
        versao: this.versao || undefined,
        motivo: undefined
      };
    }

    if (!existsSync(this.config.caminho)) {
      return {
        disponivel: false,
        origem: 'local',
        motivo: `Binário não encontrado em ${this.config.caminho}. Execute npm run lc0:instalar (GPU) ou defina LC0_REMOTO_URL (VPS → worker Tailscale).`,
        caminho: this.config.caminho,
        backend: this.config.backend
      };
    }
    if (!this.config.rede || !existsSync(this.config.rede)) {
      return {
        disponivel: false,
        origem: 'local',
        motivo: 'Rede neural não encontrada em motores/redes/. Execute npm run lc0:instalar.',
        caminho: this.config.caminho,
        backend: this.config.backend
      };
    }
    return {
      disponivel: true,
      origem: 'local',
      caminho: this.config.caminho,
      rede: this.config.rede,
      backend: this.config.backend,
      versao: this.versao || undefined
    };
  }

  /** Atualiza status do worker remoto (não bloqueia o status() síncrono). */
  async atualizarStatusRemoto(): Promise<StatusLc0> {
    const remoto = urlRemotoLc0();
    if (!remoto) return this.status();
    const cache = this.statusRemotoCache;
    if (cache && Date.now() - cache.em < CACHE_SAUDE_REMOTA_MS) return cache.valor;
    this.saudeEmCurso ??= this.buscarSaudeRemota(remoto).finally(() => {
      this.saudeEmCurso = null;
    });
    return this.saudeEmCurso;
  }

  private saudeEmCurso: Promise<StatusLc0> | null = null;

  private async buscarSaudeRemota(remoto: string): Promise<StatusLc0> {
    try {
      const dados = await fetchRemoto<{
        disponivel?: boolean;
        motivo?: string;
        caminho?: string;
        rede?: string;
        backend?: string;
        versao?: string;
        estado?: string;
      }>('/saude', { method: 'GET' }, PRAZO_SAUDE_REMOTA_MS);
      const valor: StatusLc0 = {
        disponivel: Boolean(dados.disponivel ?? dados.estado === 'pronto'),
        origem: 'remoto',
        remotoUrl: remoto,
        caminho: dados.caminho || remoto,
        rede: dados.rede || 'worker-gpu',
        backend: dados.backend ? `${dados.backend} @ ${remoto}` : `remoto@${remoto}`,
        versao: dados.versao || this.versao,
        motivo: dados.disponivel === false ? dados.motivo : undefined
      };
      this.statusRemotoCache = { em: Date.now(), valor };
      if (dados.versao) this.versao = dados.versao;
      return valor;
    } catch (erro) {
      const valor: StatusLc0 = {
        disponivel: false,
        origem: 'remoto',
        remotoUrl: remoto,
        backend: `remoto@${remoto}`,
        motivo: erro instanceof Error ? `Worker Leela inacessível (${remoto}): ${erro.message}` : `Worker Leela inacessível (${remoto}).`
      };
      this.statusRemotoCache = { em: Date.now(), valor };
      return valor;
    }
  }

  private emitir(linha: string) {
    for (const o of this.ouvintes) o(linha);
  }

  private enviar(cmd: string) {
    if (!this.proc?.stdin.writable) throw new Error('Lc0 não está em execução.');
    this.proc.stdin.write(linhaUci(cmd));
  }

  private esperar(predicado: (l: string) => boolean, timeoutMs: number, signal?: AbortSignal): Promise<string> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Abortado'));
        return;
      }
      let feito = false;
      const limpar = () => {
        if (feito) return;
        feito = true;
        this.ouvintes.delete(ouvir);
        clearTimeout(timer);
        signal?.removeEventListener('abort', aoAbort);
      };
      const aoAbort = () => {
        limpar();
        try {
          this.enviar('stop');
        } catch {
          /* ignore */
        }
        reject(new Error('Abortado'));
      };
      const ouvir = (linha: string) => {
        if (predicado(linha)) {
          limpar();
          resolve(linha);
        }
      };
      const timer = setTimeout(() => {
        limpar();
        try {
          this.enviar('stop');
        } catch {
          /* ignore */
        }
        reject(new Error('A Leela demorou demais para responder.'));
      }, timeoutMs);
      this.ouvintes.add(ouvir);
      signal?.addEventListener('abort', aoAbort, { once: true });
    });
  }

  private async isReady(timeoutMs = 30_000, signal?: AbortSignal) {
    const p = this.esperar((l) => l === 'readyok', timeoutMs, signal);
    this.enviar('isready');
    await p;
  }

  async iniciar(): Promise<void> {
    if (this.pronto && this.proc && !this.proc.killed) return;
    const st = this.status();
    if (!st.disponivel) throw new Error(st.motivo || 'Lc0 indisponível.');

    this.config = descobrirCaminhos();
    await new Promise<void>((ok, falha) => {
      let proc: ChildProcessWithoutNullStreams;
      try {
        proc = spawn(this.config.caminho, [], {
          cwd: dirname(this.config.caminho),
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          env: { ...process.env }
        });
        this.proc = proc;
      } catch (erro) {
        falha(erro instanceof Error ? erro : new Error(String(erro)));
        return;
      }

      this.buffer = '';
      proc.stdout.setEncoding('utf8');
      proc.stderr.setEncoding('utf8');

      const aoDados = (chunk: string) => {
        this.buffer += chunk;
        let idx: number;
        while ((idx = this.buffer.indexOf('\n')) >= 0) {
          const linha = this.buffer.slice(0, idx).replace(/\r$/, '');
          this.buffer = this.buffer.slice(idx + 1);
          if (!linha) continue;
          if (linha.startsWith('id name')) this.versao = linha.replace(/^id name\s+/i, '').trim();
          this.emitir(linha);
        }
      };

      proc.stdout.on('data', aoDados);
      proc.stderr.on('data', aoDados);
      proc.on('error', (erro) => {
        this.pronto = false;
        falha(erro);
      });
      proc.on('exit', () => {
        this.pronto = false;
        this.proc = null;
      });

      const timeout = setTimeout(() => {
        this.ouvintes.delete(aoUci);
        falha(new Error('Tempo esgotado ao iniciar o Lc0.'));
      }, 60_000);

      const aoUci = (linha: string) => {
        if (linha === 'uciok') {
          clearTimeout(timeout);
          this.ouvintes.delete(aoUci);
          ok();
        }
      };
      this.ouvintes.add(aoUci);
      this.enviar('uci');
    });

    // Configura rede e backend após uciok
    if (this.config.rede.endsWith('.pb.gz') || this.config.rede.endsWith('.pb')) {
      this.enviar(`setoption name WeightsFile value ${this.config.rede}`);
    }
    this.enviar(`setoption name Backend value ${this.config.backend}`);
    // MiniBatch generoso na 5090; se OOM, o usuário pode baixar via env.
    // 5090 aguenta batch alto com BT4; ajuste via LC0_MINIBATCH se precisar.
    const batch = Number(process.env.LC0_MINIBATCH || 256);
    if (Number.isFinite(batch) && batch > 0) {
      this.enviar(`setoption name MinibatchSize value ${Math.floor(batch)}`);
    }
    this.enviar('setoption name VerboseMoveStats value false');
    await this.isReady(120_000);
    this.pronto = true;
  }

  async jogar(pedido: PedidoLc0): Promise<string> {
    if (this.ehRemoto) {
      return this.jogarRemoto(pedido);
    }
    const tarefa = this.fila.then(() => this.jogarInterno(pedido));
    this.fila = tarefa.then(
      () => undefined,
      () => undefined
    );
    return tarefa;
  }

  private async jogarRemoto(pedido: PedidoLc0): Promise<string> {
    const perfil = PERFIS_LC0[pedido.nivel] ?? PERFIS_LC0['2000'];
    const timeout = Math.max(perfil.timeout, movetimeComRelogio(perfil.movetime, pedido.tempoDisponivelMs) + 20_000);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    const aoAbort = () => ctrl.abort();
    pedido.signal?.addEventListener('abort', aoAbort, { once: true });
    try {
      const dados = await fetchRemoto<{ jogada?: string; mensagem?: string }>('/jogada', {
        method: 'POST',
        body: JSON.stringify({
          fen: pedido.fen,
          nivel: pedido.nivel,
          tempoDisponivelMs: pedido.tempoDisponivelMs
        }),
        signal: ctrl.signal
      });
      const jogada = dados.jogada?.toLowerCase();
      if (!jogada || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(jogada)) {
        throw new Error(dados.mensagem || 'O worker Leela devolveu uma jogada inválida.');
      }
      return jogada;
    } catch (erro) {
      if (ctrl.signal.aborted) throw new Error('A Leela remota demorou demais ou a requisição foi cancelada.');
      throw erro instanceof Error ? erro : new Error(String(erro));
    } finally {
      clearTimeout(timer);
      pedido.signal?.removeEventListener('abort', aoAbort);
    }
  }

  private async jogarInterno(pedido: PedidoLc0): Promise<string> {
    await this.iniciar();
    const perfil = PERFIS_LC0[pedido.nivel] ?? PERFIS_LC0['2000'];
    const movetime = movetimeComRelogio(perfil.movetime, pedido.tempoDisponivelMs);
    const timeout = Math.max(perfil.timeout, movetime + 15_000);
    this.enviar('ucinewgame');
    await this.isReady(30_000, pedido.signal);
    this.enviar(`position fen ${pedido.fen}`);
    const espera = this.esperar((l) => l.startsWith('bestmove'), timeout, pedido.signal);
    this.enviar(`go movetime ${movetime}`);
    const linha = await espera;
    const jogada = parseBestmove(linha);
    if (!jogada || jogada === '0000') throw new Error('A Leela não encontrou uma jogada.');
    return jogada;
  }

  encerrar() {
    this.pronto = false;
    try {
      if (this.proc && !this.proc.killed) {
        try {
          this.enviar('quit');
        } catch {
          /* ignore */
        }
        this.proc.kill();
      }
    } catch {
      /* ignore */
    }
    this.proc = null;
    this.ouvintes.clear();
  }
}

let instancia: MotorLc0 | null = null;

export function obterMotorLc0(): MotorLc0 {
  instancia ??= new MotorLc0();
  return instancia;
}

export function statusLc0(): StatusLc0 {
  return obterMotorLc0().status();
}

/** Atualiza status real do worker (use no /api/saude e listagem de motores). */
export async function statusLc0Async(): Promise<StatusLc0> {
  const motor = obterMotorLc0();
  if (motor.ehRemoto) return motor.atualizarStatusRemoto();
  return motor.status();
}

export function encerrarLc0() {
  instancia?.encerrar();
  instancia = null;
}
