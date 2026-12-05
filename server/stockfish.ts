import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { cpus, totalmem } from 'node:os';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NivelClassico } from '../src/types';
import { CATALOGO_NIVEIS, escolherJogadaFraca, metaNivel } from '../src/lib/niveis';
import { linhaUci } from './fen';
import { ErroHttp } from './limite';

const FILA_MAXIMA = Math.max(1, Number(process.env.STOCKFISH_FILA_MAXIMA) || 16);

export interface LinhaPrincipal {
  ordem: number;
  jogada: string;
  avaliacaoCp?: number;
  mate?: number;
  profundidade: number;
  profundidadeSeletiva: number;
  nos: number;
  nosPorSegundo: number;
  tempoMs: number;
  variante: string[];
}

export interface ResultadoStockfish {
  melhorJogada: string;
  ponderacao?: string;
  linhas: LinhaPrincipal[];
  nomeMotor: string;
  origem: 'nativo' | 'wasm-completo' | 'wasm-compatibilidade';
  duracaoMs: number;
}

export interface OpcoesAnalise {
  tempoMs?: number;
  profundidade?: number;
  multiPv?: number;
  elo?: number;
  skill?: number;
  limitarForca?: boolean;
  jogadasRestritas?: string[];
  limparHash?: boolean;
  sinal?: AbortSignal;
}

export interface ConfiguracaoNivel {
  tempoMs: number;
  elo?: number;
  limitarForca: boolean;
  descricao: string;
}

export const CONFIGURACAO_NIVEIS: Record<NivelClassico, ConfiguracaoNivel> = Object.fromEntries(
  CATALOGO_NIVEIS.map((n) => [
    n.id,
    {
      // No servidor nativo o máximo pode pensar mais tempo que o fallback WASM.
      tempoMs: n.id === 'maximo' ? 30_000 : n.movetime,
      elo: n.elo ?? undefined,
      limitarForca: n.limitarForca,
      descricao: n.nome
    }
  ])
) as Record<NivelClassico, ConfiguracaoNivel>;

interface EsperaLinha {
  verificar: (linha: string) => boolean;
  resolver: (linha: string) => void;
  rejeitar: (erro: Error) => void;
  timer: NodeJS.Timeout;
}

interface AnaliseAtiva {
  linhas: Map<number, LinhaPrincipal>;
  inicio: number;
  resolver: (resultado: ResultadoStockfish) => void;
  rejeitar: (erro: Error) => void;
  timer: NodeJS.Timeout;
  sinal?: AbortSignal;
  aoAbortar?: () => void;
}

function numeroDepois(tokens: string[], chave: string): number | undefined {
  const indice = tokens.indexOf(chave);
  if (indice < 0 || indice + 1 >= tokens.length) return undefined;
  const valor = Number(tokens[indice + 1]);
  return Number.isFinite(valor) ? valor : undefined;
}

export function interpretarLinhaInfo(linha: string): LinhaPrincipal | null {
  if (!linha.startsWith('info ') || !linha.includes(' pv ')) return null;
  const tokens = linha.trim().split(/\s+/);
  const indicePv = tokens.indexOf('pv');
  if (indicePv < 0 || indicePv + 1 >= tokens.length) return null;
  const variante = tokens.slice(indicePv + 1).filter(item => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(item));
  if (!variante.length) return null;
  const indiceScore = tokens.indexOf('score');
  let avaliacaoCp: number | undefined;
  let mate: number | undefined;
  if (indiceScore >= 0 && tokens[indiceScore + 1] === 'cp') {
    const valor = Number(tokens[indiceScore + 2]);
    if (Number.isFinite(valor)) avaliacaoCp = valor;
  } else if (indiceScore >= 0 && tokens[indiceScore + 1] === 'mate') {
    const valor = Number(tokens[indiceScore + 2]);
    if (Number.isFinite(valor)) mate = valor;
  }
  return {
    ordem: numeroDepois(tokens, 'multipv') ?? 1,
    jogada: variante[0],
    avaliacaoCp,
    mate,
    profundidade: numeroDepois(tokens, 'depth') ?? 0,
    profundidadeSeletiva: numeroDepois(tokens, 'seldepth') ?? 0,
    nos: numeroDepois(tokens, 'nodes') ?? 0,
    nosPorSegundo: numeroDepois(tokens, 'nps') ?? 0,
    tempoMs: numeroDepois(tokens, 'time') ?? 0,
    variante
  };
}

function localizarMotor(): { comando: string; argumentos: string[]; origem: ResultadoStockfish['origem'] } {
  const configurado = process.env.STOCKFISH_EXECUTAVEL?.trim();
  const nativo = configurado ? resolve(configurado) : resolve('.dados-locais', 'motores', process.platform === 'win32' ? 'stockfish.exe' : 'stockfish');
  if (existsSync(nativo)) return { comando: nativo, argumentos: [], origem: 'nativo' };
  const completo = resolve('motores', 'stockfish-18', 'stockfish-18.cjs');
  if (existsSync(completo)) return { comando: process.execPath, argumentos: [completo], origem: 'wasm-completo' };
  const compatibilidade = resolve('motores', 'stockfish-18', 'stockfish-18-lite-single.cjs');
  if (existsSync(compatibilidade)) return { comando: process.execPath, argumentos: [compatibilidade], origem: 'wasm-compatibilidade' };
  throw new Error('Os arquivos do Stockfish 18 não foram encontrados. Execute npm run preparar:stockfish.');
}

class MotorStockfishServidor {
  private processo: ChildProcessWithoutNullStreams | null = null;
  private inicioPromise: Promise<void> | null = null;
  private buffer = '';
  private esperas: EsperaLinha[] = [];
  private analise: AnaliseAtiva | null = null;
  private fila: Promise<unknown> = Promise.resolve();
  /** Buscas na fila ou rodando; acima de FILA_MAXIMA o pedido é recusado com 503. */
  private pendentes = 0;
  private nome = 'Stockfish 18';
  private origem: ResultadoStockfish['origem'] = 'wasm-completo';
  private encerrando = false;
  private threads = this.calcularThreads('wasm-completo');
  private hashMb = this.calcularHash('wasm-completo');

  private calcularThreads(origem: ResultadoStockfish['origem']): number {
    if (origem === 'wasm-compatibilidade') return 1;
    const limiteSeguro = origem === 'nativo' ? 256 : 4;
    const automatico = Math.max(1, Math.min(limiteSeguro, cpus().length > 2 ? cpus().length - 1 : 1));
    const configurado = Number(process.env.STOCKFISH_THREADS);
    return Number.isFinite(configurado) && configurado > 0
      ? Math.max(1, Math.min(limiteSeguro, Math.round(configurado)))
      : automatico;
  }

  private calcularHash(origem: ResultadoStockfish['origem']): number {
    const memoriaMb = Math.floor(totalmem() / 1024 / 1024);
    const automatico = origem === 'nativo'
      ? Math.max(64, Math.min(4096, Math.floor(memoriaMb / 8)))
      : Math.max(64, Math.min(256, Math.floor(memoriaMb / 32)));
    const configurado = Number(process.env.STOCKFISH_HASH_MB);
    return Number.isFinite(configurado) && configurado >= 16
      ? Math.max(16, Math.min(origem === 'nativo' ? 8192 : 512, Math.round(configurado)))
      : automatico;
  }

  private limparEsperas(erro: Error): void {
    for (const espera of this.esperas.splice(0)) {
      clearTimeout(espera.timer);
      espera.rejeitar(erro);
    }
    if (this.analise) {
      clearTimeout(this.analise.timer);
      if (this.analise.sinal && this.analise.aoAbortar) this.analise.sinal.removeEventListener('abort', this.analise.aoAbortar);
      this.analise.rejeitar(erro);
      this.analise = null;
    }
  }

  private receberLinha(linhaBruta: string): void {
    const linha = linhaBruta.trim();
    if (!linha) return;
    if (linha.startsWith('id name ')) this.nome = linha.slice('id name '.length).trim();

    const pendentes = [...this.esperas];
    for (const espera of pendentes) {
      if (!espera.verificar(linha)) continue;
      const indice = this.esperas.indexOf(espera);
      if (indice >= 0) this.esperas.splice(indice, 1);
      clearTimeout(espera.timer);
      espera.resolver(linha);
    }

    if (!this.analise) return;
    const interpretada = interpretarLinhaInfo(linha);
    if (interpretada) {
      const anterior = this.analise.linhas.get(interpretada.ordem);
      if (!anterior || interpretada.profundidade >= anterior.profundidade) this.analise.linhas.set(interpretada.ordem, interpretada);
      return;
    }
    if (!linha.startsWith('bestmove ')) return;
    const partes = linha.split(/\s+/);
    const melhorJogada = partes[1] ?? '';
    const indicePonder = partes.indexOf('ponder');
    const ponderacao = indicePonder >= 0 ? partes[indicePonder + 1] : undefined;
    const ativa = this.analise;
    this.analise = null;
    clearTimeout(ativa.timer);
    if (ativa.sinal && ativa.aoAbortar) ativa.sinal.removeEventListener('abort', ativa.aoAbortar);
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(melhorJogada)) {
      ativa.rejeitar(new Error('O Stockfish não retornou uma jogada reconhecível.'));
      return;
    }
    ativa.resolver({
      melhorJogada,
      ponderacao,
      linhas: [...ativa.linhas.values()].sort((a, b) => a.ordem - b.ordem),
      nomeMotor: this.nome,
      origem: this.origem,
      duracaoMs: Date.now() - ativa.inicio
    });
  }

  private aguardar(verificar: (linha: string) => boolean, timeoutMs = 15_000): Promise<string> {
    return new Promise((resolver, rejeitar) => {
      const timer = setTimeout(() => {
        const indice = this.esperas.findIndex(item => item.timer === timer);
        if (indice >= 0) this.esperas.splice(indice, 1);
        rejeitar(new Error('O Stockfish demorou demais para ficar pronto.'));
      }, timeoutMs);
      this.esperas.push({ verificar, resolver, rejeitar, timer });
    });
  }

  private enviar(comando: string): void {
    if (!this.processo || this.processo.killed || !this.processo.stdin.writable) throw new Error('O processo do Stockfish não está disponível.');
    this.processo.stdin.write(linhaUci(comando));
  }

  private async iniciar(): Promise<void> {
    if (this.processo && !this.processo.killed) return;
    if (this.inicioPromise) return this.inicioPromise;
    this.inicioPromise = (async () => {
      const motor = localizarMotor();
      this.origem = motor.origem;
      this.threads = this.calcularThreads(motor.origem);
      this.hashMb = this.calcularHash(motor.origem);
      this.encerrando = false;
      const processo = spawn(motor.comando, motor.argumentos, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      this.processo = processo;
      processo.stdout.setEncoding('utf8');
      processo.stdout.on('data', (trecho: string) => {
        this.buffer += trecho;
        const linhas = this.buffer.split(/\r?\n/);
        this.buffer = linhas.pop() ?? '';
        for (const linha of linhas) this.receberLinha(linha);
      });
      processo.stderr.setEncoding('utf8');
      processo.stderr.on('data', (trecho: string) => {
        if (/fatal|error|abort|exception/i.test(trecho) && !/Shared memory not supported/i.test(trecho)) {
          console.error(`[stockfish] ${trecho.trim().slice(0, 500)}`);
        }
      });
      processo.on('error', erro => {
        this.processo = null;
        this.inicioPromise = null;
        this.limparEsperas(new Error(`O Stockfish não pôde ser iniciado: ${erro.message}`));
      });
      processo.on('exit', codigo => {
        this.processo = null;
        this.inicioPromise = null;
        if (!this.encerrando) this.limparEsperas(new Error(`O processo do Stockfish foi encerrado inesperadamente${codigo === null ? '' : ` (código ${codigo})`}.`));
      });

      const uciOk = this.aguardar(linha => linha === 'uciok', 25_000);
      this.enviar('uci');
      await uciOk;
      this.enviar(`setoption name Threads value ${this.threads}`);
      this.enviar(`setoption name Hash value ${this.hashMb}`);
      if (motor.origem === 'nativo' && this.threads > 64) this.enviar('setoption name NumaPolicy value hardware');
      this.enviar('setoption name UCI_ShowWDL value true');
      this.enviar('setoption name Move Overhead value 30');
      const syzygy = process.env.STOCKFISH_SYZYGY_PATH?.trim();
      if (syzygy && existsSync(resolve(syzygy))) {
        this.enviar(`setoption name SyzygyPath value ${resolve(syzygy)}`);
        this.enviar('setoption name SyzygyProbeDepth value 1');
      }
      const pronto = this.aguardar(linha => linha === 'readyok', 25_000);
      this.enviar('isready');
      await pronto;
    })();
    try {
      await this.inicioPromise;
    } catch (erro) {
      this.inicioPromise = null;
      throw erro;
    }
  }

  private async analisarInterno(fen: string, opcoes: OpcoesAnalise): Promise<ResultadoStockfish> {
    await this.iniciar();
    if (opcoes.sinal?.aborted) throw new Error('A análise foi cancelada.');
    if (this.analise) throw new Error('O Stockfish já está analisando outra posição.');

    const multiPv = Math.max(1, Math.min(20, Math.round(opcoes.multiPv ?? 1)));
    const tempoMs = Math.max(50, Math.min(30_000, Math.round(opcoes.tempoMs ?? 1000)));
    const profundidade = opcoes.profundidade ? Math.max(1, Math.min(80, Math.round(opcoes.profundidade))) : undefined;
    this.enviar('stop');
    if (opcoes.limparHash) this.enviar('setoption name Clear Hash');
    this.enviar(`setoption name MultiPV value ${multiPv}`);
    if (opcoes.limitarForca && opcoes.elo) {
      this.enviar('setoption name UCI_LimitStrength value true');
      // Mínimo UCI típico ≈ 1320; níveis menores usam MultiPV + escolha fraca em jogar().
      this.enviar(`setoption name UCI_Elo value ${Math.max(1320, Math.min(3190, Math.round(opcoes.elo)))}`);
      const skill = Math.max(0, Math.min(20, Math.round(opcoes.skill ?? 0)));
      this.enviar(`setoption name Skill Level value ${skill}`);
    } else {
      this.enviar('setoption name UCI_LimitStrength value false');
      this.enviar('setoption name Skill Level value 20');
    }
    const pronto = this.aguardar(linha => linha === 'readyok');
    this.enviar('isready');
    await pronto;
    this.enviar(`position fen ${fen}`);

    return new Promise<ResultadoStockfish>((resolver, rejeitar) => {
      const limite = (profundidade ? 30_000 : tempoMs) + 12_000;
      const timer = setTimeout(() => {
        if (!this.analise) return;
        this.enviar('stop');
        const ativa = this.analise;
        this.analise = null;
        if (ativa.sinal && ativa.aoAbortar) ativa.sinal.removeEventListener('abort', ativa.aoAbortar);
        rejeitar(new Error('O Stockfish demorou demais para concluir a análise.'));
      }, limite);
      const aoAbortar = () => {
        if (!this.analise) return;
        this.enviar('stop');
        clearTimeout(timer);
        this.analise = null;
        rejeitar(new Error('A análise foi cancelada.'));
      };
      this.analise = { linhas: new Map(), inicio: Date.now(), resolver, rejeitar, timer, sinal: opcoes.sinal, aoAbortar };
      if (opcoes.sinal) opcoes.sinal.addEventListener('abort', aoAbortar, { once: true });
      const restritas = opcoes.jogadasRestritas?.filter(jogada => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(jogada)).slice(0, 256) ?? [];
      const pesquisa = restritas.length ? ` searchmoves ${restritas.join(' ')}` : '';
      this.enviar(profundidade ? `go depth ${profundidade}${pesquisa}` : `go movetime ${tempoMs}${pesquisa}`);
    });
  }

  analisar(fen: string, opcoes: OpcoesAnalise = {}): Promise<ResultadoStockfish> {
    if (this.pendentes >= FILA_MAXIMA) {
      return Promise.reject(new ErroHttp(503, 'O motor está ocupado. Tente de novo em instantes.'));
    }
    this.pendentes += 1;
    const tarefa = this.fila
      .then(() => this.analisarInterno(fen, opcoes))
      .finally(() => { this.pendentes -= 1; });
    this.fila = tarefa.catch(() => undefined);
    return tarefa;
  }

  async jogar(fen: string, nivel: NivelClassico, tempoDisponivelMs?: number, sinal?: AbortSignal): Promise<ResultadoStockfish> {
    const configuracao = CONFIGURACAO_NIVEIS[nivel] ?? CONFIGURACAO_NIVEIS['1200'];
    const meta = metaNivel(nivel);
    const limiteRelogio = typeof tempoDisponivelMs === 'number' && tempoDisponivelMs > 0
      ? Math.max(80, Math.min(configuracao.tempoMs, Math.floor(tempoDisponivelMs * 0.08)))
      : configuracao.tempoMs;
    const multiPv = Math.max(1, meta.multiPvFraco);
    const resultado = await this.analisar(fen, {
      tempoMs: limiteRelogio,
      multiPv,
      elo: configuracao.elo,
      skill: meta.skill,
      limitarForca: configuracao.limitarForca,
      sinal
    });
    // Abaixo do mínimo UCI: escolhe linha MultiPV mais fraca conforme o Elo-alvo.
    if (multiPv > 1 && configuracao.elo && configuracao.elo < 1320 && resultado.linhas.length > 0) {
      const fraca = escolherJogadaFraca(
        resultado.linhas.map((l) => ({ ordem: l.ordem, jogada: l.jogada })),
        configuracao.elo
      );
      if (fraca) return { ...resultado, melhorJogada: fraca };
    }
    return resultado;
  }

  estado(): { nome: string; origem: ResultadoStockfish['origem']; threads: number; hashMb: number; disponivel: boolean } {
    try {
      const localizado = localizarMotor();
      return {
        nome: this.nome,
        origem: localizado.origem,
        threads: this.calcularThreads(localizado.origem),
        hashMb: this.calcularHash(localizado.origem),
        disponivel: true
      };
    } catch {
      return { nome: this.nome, origem: this.origem, threads: 0, hashMb: 0, disponivel: false };
    }
  }

  encerrar(): void {
    this.encerrando = true;
    try { this.enviar('quit'); } catch { /* já encerrado */ }
    this.processo?.kill();
    this.processo = null;
    this.inicioPromise = null;
  }
}

export const motorStockfish = new MotorStockfishServidor();
