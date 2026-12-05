import type {
  CasoBenchessmark,
  DescobertaEndpoint,
  DesafioSala,
  EstadoConfiguracao,
  EstadoMotorPublico,
  LinhaAnalisePublica,
  ModeloPublico,
  ModoAssistenciaModelo,
  MotorPublico,
  NivelClassico,
  PartidaOnlineEstado,
  PartidaPublicaResumo,
  PresencaSala,
  ProvedorAdministrativo,
  ProvedorEditavel,
  ResultadoConexao,
  ResultadoItemBenchessmark,
  TipoProvedor
} from '../types';
import { tokenAdmin } from './adminAuth';

/** Texto para quando o navegador não alcança o servidor (o `fetch` lança `TypeError: Failed to fetch`, em inglês). */
export const MENSAGEM_SEM_SERVIDOR = 'Não foi possível falar com o servidor.';

/** `fetch` com a falha de rede traduzida; o resto (inclusive `AbortError`) passa como veio. */
async function buscar(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (erro) {
    if (erro instanceof TypeError) throw new Error(MENSAGEM_SEM_SERVIDOR);
    throw erro;
  }
}

async function interpretar<T>(resposta: Response): Promise<T> {
  const dados = (await resposta.json().catch(() => ({ mensagem: 'A resposta do servidor não pôde ser lida.' }))) as T & {
    mensagem?: string;
  };
  if (!resposta.ok) throw new Error(dados.mensagem || 'Não foi possível concluir a operação.');
  return dados;
}

function cabecalhosAdmin(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const token = tokenAdmin();
  if (token) headers['x-token-administrativo'] = token;
  return headers;
}

export async function listarModelosPublicos(): Promise<ModeloPublico[]> {
  const resposta = await buscar('/api/jogo/modelos');
  const dados = await interpretar<{ modelos: ModeloPublico[] }>(resposta);
  return dados.modelos;
}

/** ——— Sala multiplayer ——— */
export async function salaEntrar(
  nome: string,
  clienteId?: string
): Promise<{ cliente: PresencaSala; segredo: string; sala: PresencaSala[] }> {
  const resposta = await buscar('/api/sala/entrar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome, clienteId })
  });
  return interpretar(resposta);
}

export async function salaPing(clienteId: string): Promise<{
  cliente: PresencaSala;
  sala: PresencaSala[];
  desafios: DesafioSala[];
  partida?: PartidaOnlineEstado;
  partidasPublicas?: PartidaPublicaResumo[];
}> {
  const resposta = await buscar('/api/sala/ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clienteId })
  });
  return interpretar(resposta);
}

export async function salaSair(clienteId: string): Promise<void> {
  await buscar('/api/sala/sair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clienteId })
  });
}

export async function salaDesafiar(
  deId: string,
  paraId: string,
  permitirEspectadores = false
): Promise<DesafioSala> {
  const resposta = await buscar('/api/sala/desafiar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deId, paraId, permitirEspectadores })
  });
  const dados = await interpretar<{ desafio: DesafioSala }>(resposta);
  return dados.desafio;
}

export async function salaResponder(
  clienteId: string,
  desafioId: string,
  aceitar: boolean,
  permitirEspectadores = false
): Promise<{ recusado?: boolean; partida?: PartidaOnlineEstado }> {
  const resposta = await buscar('/api/sala/responder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clienteId, desafioId, aceitar, permitirEspectadores })
  });
  return interpretar(resposta);
}

export async function salaObterPartida(id: string, clienteId?: string): Promise<PartidaOnlineEstado> {
  const headers: Record<string, string> = clienteId ? { 'x-cliente-sala': clienteId } : {};
  const resposta = await buscar(`/api/sala/partida/${id}`, { headers });
  const dados = await interpretar<{ partida: PartidaOnlineEstado }>(resposta);
  return dados.partida;
}

export async function salaJogar(
  partidaId: string,
  clienteId: string,
  de: string,
  para: string,
  promocao?: string
): Promise<PartidaOnlineEstado> {
  const resposta = await buscar(`/api/sala/partida/${partidaId}/jogada`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clienteId, de, para, promocao })
  });
  const dados = await interpretar<{ partida: PartidaOnlineEstado }>(resposta);
  return dados.partida;
}

export async function salaEnviarChat(
  partidaId: string,
  clienteId: string,
  texto: string
): Promise<PartidaOnlineEstado> {
  const resposta = await buscar(`/api/sala/partida/${partidaId}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clienteId, texto })
  });
  const dados = await interpretar<{ partida: PartidaOnlineEstado }>(resposta);
  return dados.partida;
}

export async function salaAbandonar(partidaId: string, clienteId: string): Promise<PartidaOnlineEstado> {
  const resposta = await buscar(`/api/sala/partida/${partidaId}/abandonar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clienteId })
  });
  const dados = await interpretar<{ partida: PartidaOnlineEstado }>(resposta);
  return dados.partida;
}

export async function salaListarPartidasPublicas(): Promise<PartidaPublicaResumo[]> {
  const resposta = await buscar('/api/sala/partidas-publicas');
  const dados = await interpretar<{ partidas: PartidaPublicaResumo[] }>(resposta);
  return dados.partidas;
}

export async function listarMotores(): Promise<MotorPublico[]> {
  const resposta = await buscar('/api/jogo/motores');
  const dados = await interpretar<{ motores: MotorPublico[] }>(resposta);
  return dados.motores;
}

export interface PedidoJogadaModelo {
  modeloPublicoId: string;
  fen: string;
  pgn: string;
  cor: 'w' | 'b';
  jogadasLegais?: string[];
  jogadasSan?: string[];
  estilo: string;
  assistencia?: ModoAssistenciaModelo;
  tempoBrancas: number;
  tempoPretas: number;
  controle: string;
  idPartida: string;
  idPosicao: string;
}

export interface RespostaJogadaModelo {
  jogada: string;
  tentativas: number;
  usouAlternativa?: boolean;
  ajusteQualidade?: boolean;
  perdaPrevistaCp?: number;
  motivoAlternativa?: string;
  latenciaMs?: number;
  melhorStockfish?: string;
  topStockfish?: string[];
  assistencia?: ModoAssistenciaModelo;
  nomeMotor?: string;
}

export async function solicitarJogadaModelo(pedido: PedidoJogadaModelo, sinal: AbortSignal): Promise<RespostaJogadaModelo> {
  const resposta = await buscar('/api/jogo/modelo/jogada', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assistencia: 'regio', ...pedido }),
    signal: sinal
  });
  return interpretar<RespostaJogadaModelo>(resposta);
}

export interface RespostaJogadaMotor {
  jogada: string;
  motor?: string;
  nomeMotor?: string;
  origem?: string;
  duracaoMs?: number;
  profundidade?: number;
}

export async function solicitarJogadaMotor(
  fen: string,
  nivel: NivelClassico,
  opts: { motor?: 'stockfish' | 'lc0'; tempoDisponivelMs?: number; idPartida?: string; idPosicao?: string },
  sinal: AbortSignal
): Promise<RespostaJogadaMotor> {
  const resposta = await buscar('/api/motor/jogada', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fen,
      nivel,
      motor: opts.motor ?? 'stockfish',
      tempoDisponivelMs: opts.tempoDisponivelMs,
      idPartida: opts.idPartida,
      idPosicao: opts.idPosicao
    }),
    signal: sinal
  });
  return interpretar<RespostaJogadaMotor>(resposta);
}

/** Compat: Leela via rota unificada. */
export async function solicitarJogadaLc0(
  pedido: { fen: string; nivel: NivelClassico; idPartida: string; idPosicao: string },
  sinal: AbortSignal
): Promise<{ jogada: string }> {
  const r = await solicitarJogadaMotor(pedido.fen, pedido.nivel, {
    motor: 'lc0',
    idPartida: pedido.idPartida,
    idPosicao: pedido.idPosicao
  }, sinal);
  return { jogada: r.jogada };
}

export async function consultarEstadoMotor(): Promise<EstadoMotorPublico> {
  const resposta = await buscar('/api/motor/estado');
  const dados = await interpretar<{ motor: EstadoMotorPublico }>(resposta);
  return dados.motor;
}

export async function analisarComMotor(
  fen: string,
  tempoMs = 1200,
  multiPv = 5
): Promise<{
  nomeMotor: string;
  origem: EstadoMotorPublico['origem'];
  duracaoMs: number;
  melhorJogada: string;
  linhas: LinhaAnalisePublica[];
}> {
  const resposta = await buscar('/api/motor/analisar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen, tempoMs, multiPv })
  });
  return interpretar(resposta);
}

export async function listarCasosBenchessmark(): Promise<CasoBenchessmark[]> {
  const resposta = await buscar('/api/benchessmark/casos', { headers: cabecalhosAdmin() });
  const dados = await interpretar<{ casos: CasoBenchessmark[] }>(resposta);
  return dados.casos;
}

export async function executarItemBenchessmark(
  pedido: { modeloPublicoId: string; casoId: string; modo: ModoAssistenciaModelo },
  sinal: AbortSignal
): Promise<ResultadoItemBenchessmark> {
  const resposta = await buscar('/api/benchessmark/executar-item', {
    method: 'POST',
    headers: cabecalhosAdmin({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(pedido),
    signal: sinal
  });
  const dados = await interpretar<{ resultado: ResultadoItemBenchessmark }>(resposta);
  return dados.resultado;
}

export async function listarProvedores(): Promise<ProvedorAdministrativo[]> {
  const resposta = await buscar('/api/administracao/provedores', { headers: cabecalhosAdmin() });
  const dados = await interpretar<{ provedores: ProvedorAdministrativo[] }>(resposta);
  return dados.provedores;
}

export async function salvarProvedor(
  provedor: Partial<ProvedorEditavel> & { id?: string; chave?: string }
): Promise<ProvedorAdministrativo> {
  const resposta = await buscar(provedor.id ? `/api/administracao/provedores/${provedor.id}` : '/api/administracao/provedores', {
    method: provedor.id ? 'PATCH' : 'POST',
    headers: cabecalhosAdmin({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(provedor)
  });
  const dados = await interpretar<{ provedor: ProvedorAdministrativo }>(resposta);
  return dados.provedor;
}

export async function descobrirModelos(id: string): Promise<ProvedorAdministrativo> {
  const resposta = await buscar(`/api/administracao/provedores/${id}/descobrir`, {
    method: 'POST',
    headers: cabecalhosAdmin()
  });
  const dados = await interpretar<{ provedor: ProvedorAdministrativo }>(resposta);
  return dados.provedor;
}

export async function testarProvedor(id: string): Promise<{ mensagem: string }> {
  const resposta = await buscar(`/api/administracao/provedores/${id}/testar`, {
    method: 'POST',
    headers: cabecalhosAdmin()
  });
  return interpretar<{ mensagem: string }>(resposta);
}

export async function removerProvedor(id: string): Promise<void> {
  const resposta = await buscar(`/api/administracao/provedores/${id}`, {
    method: 'DELETE',
    headers: cabecalhosAdmin()
  });
  await interpretar<{ removido: boolean }>(resposta);
}

/** ——— Assistente /conectar ——— */

/** Pública: o que a interface precisa para decidir o cartão do Início e o portão de /conectar. */
export async function obterEstadoConfiguracao(): Promise<EstadoConfiguracao> {
  const resposta = await buscar('/api/configuracao/estado');
  return interpretar<EstadoConfiguracao>(resposta);
}

/** Conecta colando a chave. A chave vai só no corpo deste POST; a resposta traz o provedor mascarado. */
export async function conectarChave(tipo: TipoProvedor, chave: string, baseUrl?: string): Promise<ResultadoConexao> {
  const resposta = await buscar('/api/administracao/conectar', {
    method: 'POST',
    headers: cabecalhosAdmin({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(baseUrl ? { tipo, chave, baseUrl } : { tipo, chave })
  });
  return interpretar<ResultadoConexao>(resposta);
}

/** Endpoint próprio: o servidor faz GET em `/models` e `/v1/models` do endereço e devolve formato e modelos, sem gravar nada. */
export async function descobrirEndpoint(baseUrl: string, chave: string): Promise<DescobertaEndpoint> {
  const resposta = await buscar('/api/administracao/endpoint-proprio/descobrir', {
    method: 'POST',
    headers: cabecalhosAdmin({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ baseUrl, chave })
  });
  return interpretar<DescobertaEndpoint>(resposta);
}

/** Endpoint próprio: refaz a descoberta no servidor e grava o provedor com os modelos marcados. */
export async function conectarEndpoint(dados: { nome?: string; baseUrl: string; chave: string; liberados: string[] }): Promise<ResultadoConexao> {
  const resposta = await buscar('/api/administracao/endpoint-proprio', {
    method: 'POST',
    headers: cabecalhosAdmin({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(dados)
  });
  return interpretar<ResultadoConexao>(resposta);
}

/** Volta da OpenRouter: o servidor troca o código pela chave e a grava; o navegador nunca vê a chave. */
export async function trocarCodigoOpenRouter(code: string, codeVerifier: string): Promise<ResultadoConexao> {
  const resposta = await buscar('/api/administracao/openrouter/trocar', {
    method: 'POST',
    headers: cabecalhosAdmin({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ code, codeVerifier })
  });
  return interpretar<ResultadoConexao>(resposta);
}

/** Apaga a chave e desativa o provedor; a lista de modelos fica para uma reconexão. */
export async function desconectarChave(idProvedor: string): Promise<ProvedorAdministrativo> {
  const resposta = await buscar(`/api/administracao/provedores/${encodeURIComponent(idProvedor)}/chave`, {
    method: 'DELETE',
    headers: cabecalhosAdmin()
  });
  const dados = await interpretar<{ provedor: ProvedorAdministrativo }>(resposta);
  return dados.provedor;
}
