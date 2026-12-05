export type Cor = 'w' | 'b';
export type ModoJogo = 'local' | 'classico' | 'modelo' | 'duelo-motores' | 'duelo-modelos' | 'benchmark' | 'online';
export type Tema = 'regio' | 'noturno' | 'claro';
/** Paleta das casas do tabuleiro (independente do tema da interface). */
export type CorTabuleiro = 'nogueira' | 'areia' | 'floresta' | 'oceano' | 'ardosia' | 'contraste';
/** Níveis por Elo aproximado (400…2500) + força máxima. */
export type NivelClassico =
  | '400'
  | '800'
  | '1000'
  | '1200'
  | '1400'
  | '1600'
  | '1800'
  | '2000'
  | '2200'
  | '2500'
  | 'maximo';
/** Motor local: Stockfish (servidor) ou Lc0 na GPU. */
export type MotorLocal = 'stockfish' | 'lc0';
/** Participante automático em duelos e benchmarks. */
export type TipoLado = 'stockfish' | 'lc0' | 'modelo';
export type EstiloModelo = 'cauteloso' | 'equilibrado' | 'agressivo' | 'criativo';
/** Apoio do Stockfish à escolha do modelo de linguagem. */
export type ModoAssistenciaModelo = 'puro' | 'orientado' | 'regio';
export type ProtocoloModelo = 'openai-chat' | 'openai-responses' | 'anthropic' | 'google';
export type TipoProvedor = 'minimax-openai' | 'minimax-anthropic' | 'stepfun' | 'opencode-zen' | 'opencode-go' | 'llamacpp' | 'openrouter' | 'openai' | 'anthropic' | 'google' | 'personalizado';
export type TipoAutenticacao = 'bearer' | 'x-api-key' | 'nenhuma';

export interface LadoAutomatico {
  tipo: TipoLado;
  nome: string;
  /** Identidade estável do participante no duelo (A/B), independente da cor. */
  papel?: 'A' | 'B';
  nivel?: NivelClassico;
  modeloPublicoId?: string;
  estilo?: EstiloModelo;
}

export interface SerieBenchmark {
  total: number;
  indice: number;
  /** Placar acumulado do “lado A” (primeiro escolhido), não necessariamente brancas. */
  pontosA: number;
  pontosB: number;
  empates: number;
  rotuloA: string;
  rotuloB: string;
  /** Em partidas pares, A joga de pretas. */
  inverterACadaPartida: boolean;
  /** ID estável da série no arquivo local (grava tudo). */
  idSerie?: string;
}

/** Uma partida dentro de uma série/benchmark arquivada. */
export interface PartidaSerieItem {
  indice: number;
  salvaEm: number;
  vencedor: Cor | null;
  /** Papel do vencedor na série: A, B ou empate. */
  vencedorPapel: 'A' | 'B' | 'empate';
  nomeVencedor: string;
  motivo: string;
  pgn: string;
  lances: number;
  nomeBrancas: string;
  nomePretas: string;
  pontosAApos: number;
  pontosBApos: number;
  empatesApos: number;
}

/** Série completa (benchmark/duelo) persistida no navegador. */
export interface SerieArquivada {
  id: string;
  versao: 1;
  iniciadaEm: number;
  atualizadaEm: number;
  concluida: boolean;
  modo: ModoJogo;
  rotuloA: string;
  rotuloB: string;
  total: number;
  pontosA: number;
  pontosB: number;
  empates: number;
  partidas: PartidaSerieItem[];
  controle?: string;
  inverterACadaPartida?: boolean;
}

export interface Preferencias {
  tema: Tema;
  /** Cores das casas do tabuleiro. */
  corTabuleiro: CorTabuleiro;
  somAtivo: boolean;
  volume: number;
  reduzirMovimento: boolean;
  mostrarDestinos: boolean;
  /** Último nível de CPU escolhido (salvo na conta). */
  nivelPreferido?: NivelClassico;
  /** Último controle de tempo escolhido (id de CONTROLES_TEMPO). */
  controlePreferido?: string;
  minutosPersonalizados?: number;
  incrementoPersonalizado?: number;
  /** Nickname da conta autenticada nesta sessão. */
  nomeJogador?: string;
  /** Nicknames com conta neste aparelho (atalhos de login). */
  nomesSalvos?: string[];
}

export interface PresencaSala {
  id: string;
  nome: string;
  status: 'sala' | 'ocupado' | 'em-partida';
  desde: number;
  ultimoPing: number;
}

export interface DesafioSala {
  id: string;
  deId: string;
  deNome: string;
  paraId: string;
  paraNome: string;
  /** Desafiante quer partida aberta a espectadores. */
  permitirEspectadores?: boolean;
  criadoEm: number;
}

export interface ChatMensagemOnline {
  id: string;
  autorId: string;
  autorNome: string;
  texto: string;
  em: number;
}

export interface PartidaOnlineEstado {
  id: string;
  brancasId: string;
  pretasId: string;
  nomeBrancas: string;
  nomePretas: string;
  fen: string;
  pgn: string;
  turno: Cor;
  status: 'ativa' | 'terminada';
  resultado?: string;
  vencedor?: Cor | null;
  ultimoLance?: { de: string; para: string; san?: string };
  atualizadaEm: number;
  /** Ambos marcaram — outros na sala podem assistir. */
  permitirEspectadores?: boolean;
  chat?: ChatMensagemOnline[];
}

/** Resumo de partida aberta a espectadores (lista da sala). */
export interface PartidaPublicaResumo {
  id: string;
  nomeBrancas: string;
  nomePretas: string;
  status: 'ativa' | 'terminada';
  turno: Cor;
  atualizadaEm: number;
  lances: number;
}

export interface PartidaArquivada {
  id: string;
  salvaEm: number;
  nomeJogador: string;
  nomeVencedor: string;
  vencedor: Cor | null;
  motivo: string;
  pgn: string;
  modo: ModoJogo;
  nomeBrancas: string;
  nomePretas: string;
  lances: number;
}

export interface ControleTempo {
  id: string;
  nome: string;
  minutos: number;
  incremento: number;
}

/**
 * Faixa de custo em dólares: o caso típico e o pior caso. É estimativa; o valor real vem da fatura do provedor.
 * `soTeto`: o teto de saída do modelo foi elevado porque o raciocínio conta nele, e o gasto típico não foi medido; a interface
 * mostra só o pior caso ("até US$ X").
 */
export type FaixaUsd = { tipico: number; pior: number; soTeto?: true };

export interface ModeloPublico {
  idPublico: string;
  provedor: string;
  nome: string;
  disponivel: boolean;
  padrao: boolean;
  /** Preço por milhão de tokens, quando os catálogos públicos o informam. */
  preco?: Omit<PrecoModelo, 'contexto'>;
  /** Estimativa de custo de uma partida e de um caso do Benchessmark, quando o preço é conhecido. */
  estimativa?: { partida: FaixaUsd; casoBenchessmark: FaixaUsd };
}

export interface ConfiguracaoJogo {
  modo: ModoJogo;
  corJogador: Cor;
  controle: ControleTempo;
  nivel: NivelClassico;
  estilo: EstiloModelo;
  /** Apoio do motor às respostas do modelo (padrão: régia). */
  assistenciaModelo?: ModoAssistenciaModelo;
  /** Só modo clássico: stockfish (servidor) ou lc0 (GPU local). */
  motorLocal?: MotorLocal;
  modeloPublicoId?: string;
  /** Multiplayer online (sala). */
  onlinePartidaId?: string;
  /** Credencial da sala (só vai ao servidor). */
  onlineClienteId?: string;
  /** Id público na sala: o que aparece em brancasId/pretasId/autorId. */
  onlineIdPublico?: string;
  /** Partida liberada a espectadores (ambos marcaram). */
  onlinePermitirEspectadores?: boolean;
  /** Duelos / benchmark: participante automático das brancas. */
  brancasAuto?: LadoAutomatico;
  /** Duelos / benchmark: participante automático das pretas. */
  pretasAuto?: LadoAutomatico;
  /** Usuário só assiste (sem mover peças). */
  apenasAssistir?: boolean;
  /** Limite de lances (meio-movimentos) para evitar partidas infinitas. */
  limiteLances?: number;
  /** Série de partidas (benchmark assistido). */
  serie?: SerieBenchmark;
  permitirDesfazer: boolean;
  inverterAutomaticamente: boolean;
  nomeBrancas: string;
  nomePretas: string;
}

export interface ResultadoPartidaInfo {
  vencedor: Cor | null;
  motivo: string;
  pgn: string;
  lances: number;
  /** Se true, encerra a série/benchmark inteiro (não abre a próxima partida). */
  encerrarSerie?: boolean;
}

export interface MotorPublico {
  id: MotorLocal;
  nome: string;
  onde: string;
  disponivel: boolean;
  descricao: string;
}

export interface PartidaPersistida {
  versao: 1;
  idPartida: string;
  configuracao: ConfiguracaoJogo;
  pgn: string;
  fen: string;
  orientacao: Cor;
  tempoBrancas: number;
  tempoPretas: number;
  iniciada: boolean;
  ativa: boolean;
  salvaEm: number;
  /** Dono da sessão (nome do jogador) — isola partidas no mesmo navegador. */
  donoSessao?: string;
  /** ID estável deste navegador/perfil — reforça isolamento local. */
  idNavegador?: string;
}

export interface ModeloAdministrativo {
  id: string;
  nome: string;
  protocolo: ProtocoloModelo;
  liberado: boolean;
  disponivel: boolean;
  manual: boolean;
  padrao: boolean;
}

/** Preço de um modelo, em dólares por milhão de tokens, tirado dos catálogos públicos (models.dev e OpenRouter). */
export interface PrecoModelo {
  entradaUsdPorMilhao: number;
  saidaUsdPorMilhao: number;
  /** Janela de contexto em tokens, quando o catálogo informa. */
  contexto?: number;
}

export interface ProvedorAdministrativo {
  id: string;
  nome: string;
  tipo: TipoProvedor;
  baseUrl: string;
  ativo: boolean;
  autenticacao: TipoAutenticacao;
  caminhoModelos: string;
  caminhoGeracao: string;
  tempoLimiteMs: number;
  chaveConfigurada: boolean;
  chaveMascarada?: string;
  modelos: ModeloAdministrativo[];
  atualizadoEm?: string;
}

/** Resposta pública de `GET /api/configuracao/estado`: decide o cartão do Início e o portão de /conectar. Sem segredo. */
export interface EstadoConfiguracao {
  temModeloUtilizavel: boolean;
  servidorLocal: boolean;
  tokenAdministrativoDefinido: boolean;
  https: boolean;
  limiteJogadasModeloMinuto: number;
}

/** Resposta de conectar por chave colada ou pela troca da OpenRouter: só o provedor mascarado e, às vezes, um aviso. */
/** Resposta de `POST /api/administracao/endpoint-proprio/descobrir`: o que o GET no endereço informado achou. Sem chave. */
export interface DescobertaEndpoint {
  formato: 'openai' | 'anthropic';
  autenticacao: TipoAutenticacao;
  /** `http` fora deste computador: a chave vai sem criptografia até o endpoint. */
  semCriptografia: boolean;
  modelos: Array<{ id: string; nome: string }>;
}

export interface ResultadoConexao {
  provedor: ProvedorAdministrativo;
  aviso?: string;
}

export interface ProvedorEditavel extends Omit<ProvedorAdministrativo, 'chaveConfigurada' | 'chaveMascarada'> {
  chave?: string;
}

export interface LinhaAnalisePublica {
  ordem: number;
  jogada: string;
  san: string;
  avaliacaoCp?: number;
  mate?: number;
  profundidade: number;
  variante: string[];
}

export interface EstadoMotorPublico {
  nome: string;
  origem: 'nativo' | 'wasm-completo' | 'wasm-compatibilidade';
  threads: number;
  hashMb: number;
  disponivel: boolean;
}

export interface CasoBenchessmark {
  id: string;
  titulo: string;
  tema: string;
  dificuldade: 'essencial' | 'avancado' | 'especialista';
  fen: string;
  descricao: string;
}

export interface ResultadoItemBenchessmark {
  casoId: string;
  modeloPublicoId: string;
  jogadaModelo?: string;
  jogadaAplicada: string;
  melhorJogada: string;
  legal: boolean;
  usouAlternativa: boolean;
  tentativas: number;
  latenciaMs: number;
  perdaCentipoes: number;
  top1: boolean;
  top3: boolean;
  nota: number;
  modo: ModoAssistenciaModelo;
  detalhes?: string;
}
