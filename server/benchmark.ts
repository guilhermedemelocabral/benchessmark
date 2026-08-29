import { Chess } from 'chess.js';
import type { NivelClassico } from '../src/types';
import { obterMotorLc0, statusLc0 } from './lc0';
import { escolherJogada } from './providers';
import { idPublico, lerBanco } from './store';

export type LadoBench = {
  tipo: 'lc0' | 'modelo' | 'aleatorio';
  nome: string;
  nivel?: NivelClassico;
  modeloPublicoId?: string;
  estilo?: string;
};

export interface PedidoBenchmark {
  brancas: LadoBench;
  pretas: LadoBench;
  partidas: number;
  limiteLances?: number;
  inverterCores?: boolean;
}

export interface ResultadoJogoBench {
  indice: number;
  vencedor: 'w' | 'b' | null;
  motivo: string;
  pgn: string;
  lances: number;
  nomeBrancas: string;
  nomePretas: string;
}

export interface RelatorioBenchmark {
  partidas: ResultadoJogoBench[];
  pontosA: number;
  pontosB: number;
  empates: number;
  rotuloA: string;
  rotuloB: string;
}

async function jogadaAleatoria(fen: string): Promise<string> {
  const jogo = new Chess(fen);
  const moves = jogo.moves({ verbose: true });
  if (!moves.length) throw new Error('Sem jogadas legais.');
  const m = moves[Math.floor(Math.random() * moves.length)];
  return `${m.from}${m.to}${m.promotion || ''}`;
}

async function jogadaModelo(modeloPublicoId: string, fen: string, estilo: string): Promise<string> {
  const banco = lerBanco();
  for (const p of banco.provedores) {
    const m = p.modelos.find((item) => item.liberado && idPublico(p.id, item.id) === modeloPublicoId);
    if (m && p.ativo) {
      const jogo = new Chess(fen);
      const r = await escolherJogada(p, m, {
        fen,
        pgn: '',
        cor: jogo.turn(),
        estilo,
        assistencia: 'puro',
        tempoBrancas: 300_000,
        tempoPretas: 300_000,
        controle: 'benchmark'
      });
      return r.jogada;
    }
  }
  throw new Error('Modelo não liberado para benchmark.');
}

async function jogadaLado(lado: LadoBench, fen: string, _idPartida: string, _idPosicao: string): Promise<string> {
  if (lado.tipo === 'aleatorio') return jogadaAleatoria(fen);
  if (lado.tipo === 'lc0') {
    const st = statusLc0();
    if (!st.disponivel) throw new Error(st.motivo || 'Lc0 indisponível');
    return obterMotorLc0().jogar({ fen, nivel: lado.nivel || '1600' });
  }
  if (lado.tipo === 'modelo' && lado.modeloPublicoId) {
    return jogadaModelo(lado.modeloPublicoId, fen, lado.estilo || 'equilibrado');
  }
  throw new Error(`Lado inválido: ${lado.nome}`);
}

async function umaPartida(
  brancas: LadoBench,
  pretas: LadoBench,
  limite: number,
  indice: number
): Promise<ResultadoJogoBench> {
  const jogo = new Chess();
  const idPartida = `bench-${Date.now()}-${indice}`;
  let plies = 0;
  while (!jogo.isGameOver() && plies < limite) {
    const lado = jogo.turn() === 'w' ? brancas : pretas;
    const fen = jogo.fen();
    const uci = await jogadaLado(lado, fen, idPartida, `${idPartida}-${plies}`);
    const de = uci.slice(0, 2);
    const para = uci.slice(2, 4);
    const promo = uci[4] as 'q' | 'r' | 'b' | 'n' | undefined;
    const mov = jogo.move({ from: de, to: para, promotion: promo || 'q' });
    if (!mov) throw new Error(`Jogada ilegal de ${lado.nome}: ${uci}`);
    plies += 1;
  }

  let vencedor: 'w' | 'b' | null = null;
  let motivo = 'Limite de lances';
  if (jogo.isCheckmate()) {
    vencedor = jogo.turn() === 'w' ? 'b' : 'w';
    motivo = 'Xeque-mate';
  } else if (jogo.isStalemate()) motivo = 'Afogamento';
  else if (jogo.isThreefoldRepetition()) motivo = 'Repetição';
  else if (jogo.isInsufficientMaterial()) motivo = 'Material insuficiente';
  else if (jogo.isDrawByFiftyMoves()) motivo = 'Cinquenta lances';
  else if (jogo.isDraw()) motivo = 'Empate';
  else if (plies >= limite) {
    vencedor = null;
    motivo = `Limite de ${limite} lances`;
  }

  return {
    indice,
    vencedor,
    motivo,
    pgn: jogo.pgn(),
    lances: plies,
    nomeBrancas: brancas.nome,
    nomePretas: pretas.nome
  };
}

export async function rodarBenchmark(pedido: PedidoBenchmark): Promise<RelatorioBenchmark> {
  const total = Math.min(32, Math.max(1, Math.floor(pedido.partidas || 1)));
  const limite = Math.min(600, Math.max(20, Math.floor(pedido.limiteLances || 200)));
  const rotuloA = pedido.brancas.nome;
  const rotuloB = pedido.pretas.nome;
  let pontosA = 0;
  let pontosB = 0;
  let empates = 0;
  const partidas: ResultadoJogoBench[] = [];

  for (let i = 0; i < total; i++) {
    const inverter = Boolean(pedido.inverterCores) && i % 2 === 1;
    const brancas = inverter ? pedido.pretas : pedido.brancas;
    const pretas = inverter ? pedido.brancas : pedido.pretas;
    console.log(`[benchmark] Partida ${i + 1}/${total}: ${brancas.nome} (B) × ${pretas.nome} (P)`);
    const r = await umaPartida(brancas, pretas, limite, i);
    partidas.push(r);
    const aEhBrancas = brancas.nome === rotuloA;
    if (r.vencedor === null) empates += 1;
    else if (r.vencedor === 'w') {
      if (aEhBrancas) pontosA += 1;
      else pontosB += 1;
    } else {
      if (aEhBrancas) pontosB += 1;
      else pontosA += 1;
    }
    console.log(`[benchmark] → ${r.motivo} | placar ${rotuloA} ${pontosA}-${pontosB} ${rotuloB}`);
  }

  return { partidas, pontosA, pontosB, empates, rotuloA, rotuloB };
}
