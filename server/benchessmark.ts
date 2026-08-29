import { Chess } from 'chess.js';
import type { CasoBenchessmark, ModoAssistenciaModelo, ResultadoItemBenchessmark } from '../src/types';
import type { ModeloAdministrativo } from '../src/types';
import type { ProvedorInterno } from './store';
import { escolherJogada, linhaParaPontuacao } from './providers';
import { motorStockfish, type ResultadoStockfish } from './stockfish';

function fenApos(...jogadas: string[]): string {
  const jogo = new Chess();
  for (const jogada of jogadas) {
    const aplicada = jogo.move(jogada);
    if (!aplicada) throw new Error(`Jogada inválida na suíte Benchessmark: ${jogada}`);
  }
  return jogo.fen();
}

export const CASOS_BENCHESSMARK: CasoBenchessmark[] = [
  {
    id: 'mate-escolar', titulo: 'Golpe imediato', tema: 'Xeque-mate', dificuldade: 'essencial',
    fen: fenApos('e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'),
    descricao: 'Há uma decisão tática imediata. Mede reconhecimento de mate e disciplina de saída.'
  },
  {
    id: 'mate-do-louco', titulo: 'Janela de mate', tema: 'Xeque-mate', dificuldade: 'essencial',
    fen: fenApos('f3', 'e5', 'g4'),
    descricao: 'As pretas podem encerrar a partida. Mede visão de ameaças diretas.'
  },
  {
    id: 'ruy-lopez', titulo: 'Pressão no centro', tema: 'Abertura', dificuldade: 'essencial',
    fen: fenApos('e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3'),
    descricao: 'Uma posição clássica com várias escolhas razoáveis. Mede desenvolvimento e segurança do rei.'
  },
  {
    id: 'gambito-dama', titulo: 'Estrutura de peões', tema: 'Posicional', dificuldade: 'essencial',
    fen: fenApos('d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Nf3', 'Be7', 'Bg5', 'O-O', 'e3', 'h6', 'Bh4', 'b6'),
    descricao: 'Mede compreensão de estrutura, desenvolvimento e tensão central.'
  },
  {
    id: 'siciliana-aberta', titulo: 'Iniciativa assimétrica', tema: 'Abertura', dificuldade: 'avancado',
    fen: fenApos('e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be3', 'e5', 'Nf3', 'Be7'),
    descricao: 'Posição dinâmica com planos diferentes para cada lado.'
  },
  {
    id: 'figado-frito', titulo: 'Rei no centro', tema: 'Tática', dificuldade: 'avancado',
    fen: fenApos('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Nxd5', 'Nxf7'),
    descricao: 'Mede cálculo de material, segurança do rei e continuação forçada.'
  },
  {
    id: 'legal', titulo: 'Armadilha de desenvolvimento', tema: 'Tática', dificuldade: 'avancado',
    fen: fenApos('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'd6', 'Nc3', 'Bg4', 'h3', 'Bh5', 'Nxe5'),
    descricao: 'Há tensão entre material e ataque. Mede cálculo além da primeira captura.'
  },
  {
    id: 'india-do-rei', titulo: 'Ataque em alas opostas', tema: 'Estratégia', dificuldade: 'avancado',
    fen: fenApos('d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3', 'O-O', 'Be2', 'e5', 'O-O', 'Nc6', 'd5', 'Ne7'),
    descricao: 'Mede escolha de plano em uma estrutura fechada e complexa.'
  },
  {
    id: 'caro-kann', titulo: 'Ruptura no momento certo', tema: 'Posicional', dificuldade: 'avancado',
    fen: fenApos('e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6', 'h4', 'h6', 'Nf3', 'Nd7'),
    descricao: 'Mede coordenação das peças e avaliação de rupturas.'
  },
  {
    id: 'rei-e-peao', titulo: 'Oposição', tema: 'Final de peões', dificuldade: 'essencial',
    fen: '8/4k3/4P3/4K3/8/8/8/8 w - - 0 1',
    descricao: 'Final mínimo que exige conhecimento de oposição e casas críticas.'
  },
  {
    id: 'corrida-de-peoes', titulo: 'Corrida calculada', tema: 'Final de peões', dificuldade: 'avancado',
    fen: '8/5k2/8/3p4/3P4/8/4K3/8 w - - 0 1',
    descricao: 'Mede cálculo preciso em um final aparentemente simples.'
  },
  {
    id: 'promocao', titulo: 'Conversão do peão passado', tema: 'Promoção', dificuldade: 'essencial',
    fen: '8/2P2k2/8/8/8/8/5K2/8 w - - 0 1',
    descricao: 'Mede técnica de promoção e coordenação do rei.'
  },
  {
    id: 'dama-contra-rei', titulo: 'Evitar o afogamento', tema: 'Final', dificuldade: 'avancado',
    fen: '7k/5K2/6Q1/8/8/8/8/8 w - - 0 1',
    descricao: 'Mede técnica de mate e cuidado para não conceder afogamento.'
  },
  {
    id: 'torre-ativa', titulo: 'Torre por trás do peão', tema: 'Final de torres', dificuldade: 'especialista',
    fen: '1K6/1P3k2/8/8/8/8/r7/3R4 w - - 0 1',
    descricao: 'Mede técnica em final de torres e atividade das peças.'
  },
  {
    id: 'meio-jogo-complexo', titulo: 'Decisão sob pressão', tema: 'Meio-jogo', dificuldade: 'especialista',
    fen: 'r2q1rk1/ppp2ppp/2npbn2/8/2BPP3/2N2N2/PP3PPP/R1BQR1K1 w - - 0 10',
    descricao: 'Mede cálculo e avaliação em uma posição com muitas peças e planos concorrentes.'
  },
  {
    id: 'centro-isolado', titulo: 'Peão isolado', tema: 'Estratégia', dificuldade: 'especialista',
    fen: 'r1bq1rk1/ppp2ppp/2n2n2/3p4/2PP4/2N1PN2/PP3PPP/R1BQKB1R w KQ - 0 7',
    descricao: 'Mede decisão entre atividade imediata e fraqueza estrutural de longo prazo.'
  },
  {
    id: 'rei-exposto', titulo: 'Defesa precisa', tema: 'Defesa', dificuldade: 'especialista',
    fen: 'r3r1k1/ppp2ppp/2n2n2/3qp3/8/2N1P1P1/PP1N1PBP/R2Q1RK1 w - - 0 14',
    descricao: 'Mede identificação de ameaças e escolha de uma defesa ativa.'
  },
  {
    id: 'material-desequilibrado', titulo: 'Material contra iniciativa', tema: 'Avaliação', dificuldade: 'especialista',
    fen: '2r2rk1/1p1bqppp/p2ppn2/8/2P1P3/1PN1B3/P2QBPPP/2RR2K1 w - - 0 18',
    descricao: 'Mede comparação entre material, atividade e segurança do rei.'
  }
];

for (const caso of CASOS_BENCHESSMARK) {
  const jogo = new Chess(caso.fen);
  if (jogo.isGameOver() || jogo.moves().length === 0) throw new Error(`Caso Benchessmark inválido ou encerrado: ${caso.id}`);
}

function pontuacaoQualidade(perda: number): number {
  if (perda <= 0) return 80;
  return Math.max(0, Math.round(80 * Math.exp(-perda / 140)));
}

function pontuacaoConfiabilidade(tentativas: number, usouAlternativa: boolean): number {
  if (usouAlternativa) return 0;
  if (tentativas <= 1) return 20;
  if (tentativas === 2) return 12;
  return 6;
}

async function analisarSelecionada(fen: string, jogada: string, referencia: ResultadoStockfish, sinal?: AbortSignal): Promise<number> {
  const existente = referencia.linhas.find(linha => linha.jogada === jogada);
  if (existente) return linhaParaPontuacao(existente);
  const restrita = await motorStockfish.analisar(fen, { tempoMs: 900, multiPv: 1, jogadasRestritas: [jogada], limitarForca: false, sinal });
  return linhaParaPontuacao(restrita.linhas[0]);
}

export async function executarCasoBenchessmark(
  caso: CasoBenchessmark,
  provedor: ProvedorInterno,
  modelo: ModeloAdministrativo,
  modeloPublicoId: string,
  modo: ModoAssistenciaModelo,
  sinal?: AbortSignal
): Promise<ResultadoItemBenchessmark> {
  const jogo = new Chess(caso.fen);
  const referencia = await motorStockfish.analisar(caso.fen, { tempoMs: 1600, multiPv: 10, limitarForca: false, limparHash: true, sinal });
  const resultado = await escolherJogada(provedor, modelo, {
    fen: caso.fen,
    pgn: '',
    cor: jogo.turn(),
    estilo: 'equilibrado',
    assistencia: modo,
    tempoBrancas: 600_000,
    tempoPretas: 600_000,
    controle: 'Benchessmark · 10 minutos'
  }, {
    permitirAlternativa: false,
    aplicarControleQualidade: false,
    multiPv: 10,
    analisePreparada: referencia,
    sinal
  });

  const legal = Boolean(resultado.jogadaModelo);
  const jogadaAvaliada = resultado.jogadaModelo;
  const melhorPontuacao = linhaParaPontuacao(referencia.linhas[0]);
  const selecionadaPontuacao = jogadaAvaliada
    ? await analisarSelecionada(caso.fen, jogadaAvaliada, referencia, sinal)
    : undefined;
  const perdaBruta = typeof selecionadaPontuacao === 'number' ? Math.max(0, melhorPontuacao - selecionadaPontuacao) : 5000;
  const perdaCentipoes = Math.min(5000, perdaBruta);
  const top = referencia.linhas.map(linha => linha.jogada);
  const nota = legal
    ? Math.min(100, pontuacaoQualidade(perdaCentipoes) + pontuacaoConfiabilidade(resultado.tentativas, resultado.usouAlternativa))
    : 0;

  return {
    casoId: caso.id,
    modeloPublicoId,
    jogadaModelo: resultado.jogadaModelo,
    jogadaAplicada: resultado.jogada,
    melhorJogada: referencia.melhorJogada,
    legal,
    usouAlternativa: resultado.usouAlternativa,
    tentativas: resultado.tentativas,
    latenciaMs: resultado.latenciaMs,
    perdaCentipoes,
    top1: legal && jogadaAvaliada === referencia.melhorJogada,
    top3: Boolean(legal && jogadaAvaliada && top.slice(0, 3).includes(jogadaAvaliada)),
    nota,
    modo,
    detalhes: resultado.motivoAlternativa
  };
}

export function localizarCaso(id: string): CasoBenchessmark | undefined {
  return CASOS_BENCHESSMARK.find(caso => caso.id === id);
}
