import { Chess, type Move } from 'chess.js';
import { z } from 'zod';
import type { ModeloAdministrativo, ModoAssistenciaModelo, ProtocoloModelo } from '../src/types';
import type { ProvedorInterno } from './store';
import { fetchProtegido, juntarUrl } from './security';
import { motorStockfish, type LinhaPrincipal, type ResultadoStockfish } from './stockfish';

const objetoModelo = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  display_name: z.string().optional(),
  model: z.string().optional()
}).passthrough();

const respostaEscolhaSchema = z.object({
  escolha: z.string().optional(),
  codigo: z.string().optional(),
  jogada: z.string().optional(),
  move: z.string().optional()
}).strict().refine(valor => [valor.escolha, valor.codigo, valor.jogada, valor.move].filter(item => typeof item === 'string' && item.trim()).length === 1);

export interface CandidatoModelo {
  codigo: string;
  uci: string;
  san: string;
  ordem?: number;
  avaliacaoCp?: number;
  mate?: number;
  profundidade?: number;
  varianteSan?: string[];
}

export interface ResultadoEscolhaJogada {
  jogada: string;
  jogadaModelo?: string;
  tentativas: number;
  usouAlternativa: boolean;
  ajusteQualidade: boolean;
  perdaPrevistaCp?: number;
  motivoAlternativa?: string;
  latenciaMs: number;
  melhorStockfish: string;
  topStockfish: string[];
  assistencia: ModoAssistenciaModelo;
  nomeMotor?: string;
}

export interface EntradaJogada {
  fen: string;
  pgn: string;
  cor: 'w' | 'b';
  estilo: string;
  assistencia: ModoAssistenciaModelo;
  tempoBrancas: number;
  tempoPretas: number;
  controle: string;
}

interface OpcoesEscolha {
  permitirAlternativa?: boolean;
  aplicarControleQualidade?: boolean;
  tempoAnaliseMs?: number;
  multiPv?: number;
  analisePreparada?: ResultadoStockfish | null;
  sinal?: AbortSignal;
}

/** Mensagem de quando o provedor responde 401/403; `conectarComChave` reconhece por ela. */
export const MENSAGEM_CHAVE_RECUSADA = 'A chave de acesso foi recusada.';

export function cabecalhos(provedor: ProvedorInterno): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (provedor.chave) {
    if (provedor.autenticacao === 'x-api-key') h['X-Api-Key'] = provedor.chave;
    else if (provedor.autenticacao === 'bearer') h.Authorization = `Bearer ${provedor.chave}`;
  }
  // Os provedores de protocolo Anthropic exigem a versão também na listagem de modelos, não só na geração.
  // Endpoint próprio com x-api-key: pode ser um gateway no formato Anthropic, que recusa a listagem sem a versão.
  const proprioAnthropic = provedor.tipo === 'personalizado' && provedor.autenticacao === 'x-api-key';
  if (provedor.tipo === 'anthropic' || provedor.tipo === 'minimax-anthropic' || proprioAnthropic) h['anthropic-version'] = '2023-06-01';
  return h;
}

export function inferir(tipo: ProvedorInterno['tipo'], id: string): ProtocoloModelo {
  const n = id.toLowerCase();
  if (tipo === 'minimax-anthropic' || tipo === 'anthropic') return 'anthropic';
  if (tipo === 'opencode-zen') {
    if (n.includes('gemini')) return 'google';
    if (n.includes('claude') || n.includes('qwen')) return 'anthropic';
    if (n.startsWith('gpt-') || n.includes('codex')) return 'openai-responses';
    return 'openai-chat';
  }
  if (tipo === 'opencode-go') {
    if (n.includes('minimax') || n.includes('qwen')) return 'anthropic';
    return 'openai-chat';
  }
  return 'openai-chat';
}

/** Endpoint próprio no formato Anthropic gera em `.../messages`; os modelos novos dele seguem esse protocolo. */
function personalizadoAnthropic(provedor: ProvedorInterno): boolean {
  return provedor.tipo === 'personalizado' && /\/messages$/.test(provedor.caminhoGeracao);
}

function protocoloDoProvedor(provedor: ProvedorInterno, id: string): ProtocoloModelo {
  return personalizadoAnthropic(provedor) ? 'anthropic' : inferir(provedor.tipo, id);
}

export function normalizarModelos(dados: unknown, provedor: ProvedorInterno): ModeloAdministrativo[] {
  let lista: unknown[] = [];
  if (Array.isArray(dados)) lista = dados;
  else if (dados && typeof dados === 'object') {
    const d = dados as Record<string, unknown>;
    if (Array.isArray(d.data)) lista = d.data;
    else if (Array.isArray(d.models)) lista = d.models;
    else if (Array.isArray(d.items)) lista = d.items;
  }
  const anteriores = new Map(provedor.modelos.map(modelo => [modelo.id, modelo]));
  const vistos = new Set<string>();
  const saida: ModeloAdministrativo[] = [];
  for (const item of lista) {
    const resultado = objetoModelo.safeParse(typeof item === 'string' ? { id: item } : item);
    if (!resultado.success) continue;
    const id = (resultado.data.id || resultado.data.name || resultado.data.model || '').trim();
    if (!id || id.length > 240 || vistos.has(id)) continue;
    vistos.add(id);
    const anterior = anteriores.get(id);
    saida.push({
      id,
      nome: (anterior?.nome || resultado.data.display_name || resultado.data.name || id).slice(0, 240),
      protocolo: anterior?.protocolo || protocoloDoProvedor(provedor, id),
      liberado: anterior?.liberado ?? false,
      disponivel: true,
      manual: anterior?.manual ?? false,
      padrao: anterior?.padrao ?? false
    });
  }
  for (const antigo of provedor.modelos.filter(modelo => modelo.manual && !vistos.has(modelo.id))) saida.push({ ...antigo, disponivel: true });
  return saida.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

function fallbackCatalogo(provedor: ProvedorInterno): ModeloAdministrativo[] {
  if (provedor.tipo === 'stepfun') {
    return ['step-3.7-flash', 'step-3.5-flash-2603', 'step-3.5-flash'].map(id => provedor.modelos.find(modelo => modelo.id === id) ?? {
      id, nome: id, protocolo: 'openai-chat', liberado: false, disponivel: true, manual: false, padrao: false
    });
  }
  if (provedor.tipo === 'minimax-openai' || provedor.tipo === 'minimax-anthropic') {
    const protocolo = provedor.tipo === 'minimax-anthropic' ? 'anthropic' : 'openai-chat';
    return [provedor.modelos.find(modelo => modelo.id === 'MiniMax-M3') ?? {
      id: 'MiniMax-M3', nome: 'MiniMax-M3', protocolo, liberado: false, disponivel: true, manual: false, padrao: false
    }];
  }
  return [];
}

/** A lista da OpenRouter passa de 1 MiB (cerca de 0,9 MB em 2026-12); o padrão de fetchProtegido a derrubaria. */
const MAXIMO_BYTES_LISTA_OPENROUTER = 4 * 1024 * 1024;
/** Páginas de /v1/models da Anthropic: 1000 por página e no máximo 5 páginas. */
const MODELOS_POR_PAGINA_ANTHROPIC = 1000;
const MAXIMO_PAGINAS_ANTHROPIC = 5;

async function lerDoProvedor(provedor: ProvedorInterno, endereco: string, maximoBytes?: number): Promise<unknown> {
  const resposta = await fetchProtegido(endereco, {
    headers: cabecalhos(provedor),
    timeoutMs: provedor.tempoLimiteMs,
    tipo: provedor.tipo,
    maximoBytes
  });
  if (resposta.status === 401 || resposta.status === 403) throw new Error(MENSAGEM_CHAVE_RECUSADA);
  if (resposta.status < 200 || resposta.status >= 300) throw new Error(`O provedor respondeu com o código ${resposta.status}.`);
  return resposta.dados;
}

/** GET cru em `baseUrl + caminhoModelos`, sem normalizar: a descoberta do endpoint próprio olha a forma da resposta. */
export function lerModelosBrutos(provedor: ProvedorInterno): Promise<unknown> {
  // Gateways agregadores listam centenas de modelos: o mesmo limite da lista da OpenRouter.
  return lerDoProvedor(provedor, juntarUrl(provedor.baseUrl, provedor.caminhoModelos), MAXIMO_BYTES_LISTA_OPENROUTER);
}

function lerListaDeModelos(provedor: ProvedorInterno, endereco: string): Promise<unknown> {
  return lerDoProvedor(provedor, endereco, provedor.tipo === 'openrouter' ? MAXIMO_BYTES_LISTA_OPENROUTER : undefined);
}

/**
 * A OpenRouter lista /models sem autenticação (200 mesmo sem chave), então a lista não prova a chave.
 * GET /key exige o bearer e devolve 401 sem chave válida. Doc: https://openrouter.ai/docs/api-reference/api-keys/get-current-key
 */
async function conferirChaveOpenRouter(provedor: ProvedorInterno): Promise<void> {
  await lerDoProvedor(provedor, juntarUrl(provedor.baseUrl, '/key'));
}

/**
 * GET /v1/models da Anthropic devolve `{ data, first_id, has_more, last_id }`; a página seguinte é pedida com `after_id=<last_id>`.
 * `limit` vai de 1 a 1000 (padrão 20). Doc: https://platform.claude.com/docs/en/api/models/list
 */
async function lerModelosAnthropic(provedor: ProvedorInterno, enderecoBase: string): Promise<unknown> {
  const itens: unknown[] = [];
  let endereco = `${enderecoBase}?limit=${MODELOS_POR_PAGINA_ANTHROPIC}`;
  for (let pagina = 0; pagina < MAXIMO_PAGINAS_ANTHROPIC; pagina += 1) {
    const dados = await lerListaDeModelos(provedor, endereco);
    const objeto = dados && typeof dados === 'object' ? dados as Record<string, unknown> : {};
    if (Array.isArray(objeto.data)) itens.push(...objeto.data);
    const ultimo = objeto.last_id;
    if (objeto.has_more !== true || typeof ultimo !== 'string' || !ultimo) break;
    endereco = `${enderecoBase}?limit=${MODELOS_POR_PAGINA_ANTHROPIC}&after_id=${encodeURIComponent(ultimo)}`;
  }
  return { data: itens };
}

export async function buscarModelos(provedor: ProvedorInterno, permitirFallback = true): Promise<{ modelos: ModeloAdministrativo[]; usouFallback: boolean }> {
  if (provedor.autenticacao !== 'nenhuma' && !provedor.chave) throw new Error('Informe a chave de acesso antes de buscar os modelos.');
  try {
    if (provedor.tipo === 'openrouter') await conferirChaveOpenRouter(provedor);
    const endereco = juntarUrl(provedor.baseUrl, provedor.caminhoModelos);
    const anthropic = provedor.tipo === 'anthropic' || personalizadoAnthropic(provedor);
    const dados = anthropic ? await lerModelosAnthropic(provedor, endereco) : await lerListaDeModelos(provedor, endereco);
    const modelos = normalizarModelos(dados, provedor);
    if (!modelos.length) throw new Error('O provedor não retornou uma lista de modelos reconhecível.');
    return { modelos, usouFallback: false };
  } catch (erro) {
    const reserva = permitirFallback ? fallbackCatalogo(provedor) : [];
    if (reserva.length) return { modelos: reserva, usouFallback: true };
    throw erro;
  }
}

function textoResposta(dados: unknown, protocolo: ProtocoloModelo): string {
  if (!dados || typeof dados !== 'object') return '';
  const d = dados as Record<string, unknown>;
  if (protocolo === 'openai-chat') {
    const escolhas = Array.isArray(d.choices) ? d.choices as Array<Record<string, unknown>> : [];
    const mensagem = escolhas[0]?.message as Record<string, unknown> | undefined;
    const chamadas = Array.isArray(mensagem?.tool_calls) ? mensagem?.tool_calls as Array<Record<string, unknown>> : [];
    const funcao = chamadas[0]?.function as Record<string, unknown> | undefined;
    if (typeof funcao?.arguments === 'string') return funcao.arguments;
    const conteudo = mensagem?.content;
    if (typeof conteudo === 'string') return conteudo;
    if (Array.isArray(conteudo)) return (conteudo as Array<Record<string, unknown>>).map(parte => typeof parte.text === 'string' ? parte.text : '').join('');
  }
  if (protocolo === 'openai-responses') {
    if (typeof d.output_text === 'string') return d.output_text;
    const output = Array.isArray(d.output) ? d.output as Array<Record<string, unknown>> : [];
    return output.flatMap(item => Array.isArray(item.content) ? item.content as Array<Record<string, unknown>> : [])
      .map(conteudo => typeof conteudo.text === 'string' ? conteudo.text : typeof conteudo.arguments === 'string' ? conteudo.arguments : '')
      .join('');
  }
  if (protocolo === 'anthropic') {
    const conteudo = Array.isArray(d.content) ? d.content as Array<Record<string, unknown>> : [];
    return conteudo.map(item => typeof item.text === 'string' ? item.text : typeof item.input === 'object' ? JSON.stringify(item.input) : '').join('');
  }
  const candidatos = Array.isArray(d.candidates) ? d.candidates as Array<Record<string, unknown>> : [];
  const conteudo = candidatos[0]?.content as Record<string, unknown> | undefined;
  const partes = Array.isArray(conteudo?.parts) ? conteudo.parts as Array<Record<string, unknown>> : [];
  return partes.map(parte => typeof parte.text === 'string' ? parte.text : '').join('');
}

function respostaTruncada(dados: unknown, protocolo: ProtocoloModelo): boolean {
  if (!dados || typeof dados !== 'object') return false;
  const d = dados as Record<string, unknown>;
  if (protocolo === 'openai-chat') {
    const escolhas = Array.isArray(d.choices) ? d.choices as Array<Record<string, unknown>> : [];
    return escolhas[0]?.finish_reason === 'length';
  }
  if (protocolo === 'openai-responses') {
    return d.status === 'incomplete' || Boolean(d.incomplete_details);
  }
  if (protocolo === 'anthropic') return d.stop_reason === 'max_tokens';
  const candidatos = Array.isArray(d.candidates) ? d.candidates as Array<Record<string, unknown>> : [];
  return candidatos[0]?.finishReason === 'MAX_TOKENS';
}

function limparBloco(texto: string): string {
  return texto.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
}

function objetosJson(texto: string): unknown[] {
  const limpo = limparBloco(texto);
  try { return [JSON.parse(limpo)]; } catch { /* tenta localizar objetos simples */ }
  const resultados: unknown[] = [];
  let inicio = -1;
  let profundidade = 0;
  let emString = false;
  let escape = false;
  for (let indice = 0; indice < limpo.length; indice += 1) {
    const caractere = limpo[indice];
    if (emString) {
      if (escape) escape = false;
      else if (caractere === '\\') escape = true;
      else if (caractere === '"') emString = false;
      continue;
    }
    if (caractere === '"') { emString = true; continue; }
    if (caractere === '{') {
      if (profundidade === 0) inicio = indice;
      profundidade += 1;
    } else if (caractere === '}' && profundidade > 0) {
      profundidade -= 1;
      if (profundidade === 0 && inicio >= 0) {
        try { resultados.push(JSON.parse(limpo.slice(inicio, indice + 1))); } catch { /* ignora */ }
        inicio = -1;
      }
    }
  }
  return resultados;
}

function normalizarSan(valor: string): string {
  return valor.trim().replace(/[+#?!]+$/g, '').replace(/^0-0-0$/i, 'O-O-O').replace(/^0-0$/i, 'O-O').toLowerCase();
}

export function extrairEscolha(texto: string, candidatos: CandidatoModelo[], permitidas: Set<string>): string | null {
  const porCodigo = new Map(candidatos.map(candidato => [candidato.codigo.toUpperCase(), candidato.uci]));
  const porSan = new Map<string, string[]>();
  for (const candidato of candidatos) {
    const chave = normalizarSan(candidato.san);
    porSan.set(chave, [...(porSan.get(chave) ?? []), candidato.uci]);
  }

  const validar = (valor: unknown): string | null => {
    if (typeof valor !== 'string') return null;
    const limpo = valor.trim();
    const codigo = porCodigo.get(limpo.toUpperCase());
    if (codigo && permitidas.has(codigo)) return codigo;
    const uci = limpo.toLowerCase();
    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci) && permitidas.has(uci)) return uci;
    const san = porSan.get(normalizarSan(limpo));
    return san?.length === 1 && permitidas.has(san[0]) ? san[0] : null;
  };

  const objetos = objetosJson(texto);
  if (objetos.length === 1) {
    const resultado = respostaEscolhaSchema.safeParse(objetos[0]);
    if (resultado.success) {
      const valor = resultado.data.escolha ?? resultado.data.codigo ?? resultado.data.jogada ?? resultado.data.move;
      const encontrado = validar(valor);
      if (encontrado) return encontrado;
    }
  }
  const inteiro = limparBloco(texto);
  if (/^(?:J\d{2,3}|[a-h][1-8][a-h][1-8][qrbn]?)$/i.test(inteiro)) return validar(inteiro);
  return null;
}

export function extrairJogada(texto: string, legais: Set<string>): string | null {
  const candidatos = [...legais].map((uci, indice) => ({ codigo: `J${String(indice + 1).padStart(2, '0')}`, uci, san: uci }));
  return extrairEscolha(texto, candidatos, legais);
}

function caminhoGeracaoPadrao(provedor: ProvedorInterno, modelo: ModeloAdministrativo): string {
  if (modelo.protocolo === 'google') return `/models/${encodeURIComponent(modelo.id)}:generateContent`;
  if (provedor.tipo === 'opencode-zen' || provedor.tipo === 'opencode-go') {
    if (modelo.protocolo === 'openai-responses') return '/responses';
    if (modelo.protocolo === 'anthropic') return '/messages';
    return '/chat/completions';
  }
  return provedor.caminhoGeracao;
}

export function caminhoGeracaoPara(provedor: ProvedorInterno, modelo: ModeloAdministrativo): string {
  return caminhoGeracaoPadrao(provedor, modelo);
}

function uciParaSan(jogo: Chess, uci: string): string | null {
  try {
    const movimento = jogo.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
    return movimento.san;
  } catch {
    return null;
  }
}

function varianteParaSan(fen: string, variante: string[]): string[] {
  const copia = new Chess(fen);
  const saida: string[] = [];
  for (const uci of variante.slice(0, 10)) {
    const san = uciParaSan(copia, uci);
    if (!san) break;
    saida.push(san);
  }
  return saida;
}

function candidatosDoMotor(fen: string, movimentos: Move[], analise: ResultadoStockfish | null, assistencia: ModoAssistenciaModelo): CandidatoModelo[] {
  const legais = new Map(movimentos.map(movimento => [`${movimento.from}${movimento.to}${movimento.promotion || ''}`, movimento]));
  const alvo = assistencia === 'regio' ? 6 : assistencia === 'orientado' ? 10 : movimentos.length;
  const saida: CandidatoModelo[] = [];
  const vistos = new Set<string>();
  if (assistencia !== 'puro' && analise) {
    const melhorPontuacao = linhaParaPontuacao(analise.linhas[0]);
    const janela = assistencia === 'regio' ? 55 : 180;
    for (const linha of analise.linhas) {
      const movimento = legais.get(linha.jogada);
      if (!movimento || vistos.has(linha.jogada)) continue;
      const perda = Math.max(0, melhorPontuacao - linhaParaPontuacao(linha));
      if (saida.length > 0 && perda > janela) continue;
      vistos.add(linha.jogada);
      saida.push({
        codigo: '',
        uci: linha.jogada,
        san: movimento.san,
        ordem: linha.ordem,
        avaliacaoCp: linha.avaliacaoCp,
        mate: linha.mate,
        profundidade: linha.profundidade,
        varianteSan: varianteParaSan(fen, linha.variante)
      });
      if (saida.length >= alvo) break;
    }
    if (saida.length) return saida.map((candidato, indice) => ({ ...candidato, codigo: `J${String(indice + 1).padStart(2, '0')}` }));
  }
  const restantes = movimentos
    .map(movimento => ({ movimento, uci: `${movimento.from}${movimento.to}${movimento.promotion || ''}` }))
    .filter(item => !vistos.has(item.uci))
    .sort((a, b) => a.movimento.san.localeCompare(b.movimento.san, 'pt-BR'));
  for (const item of restantes) {
    if (saida.length >= alvo) break;
    saida.push({ codigo: '', uci: item.uci, san: item.movimento.san });
  }
  return saida.map((candidato, indice) => ({ ...candidato, codigo: `J${String(indice + 1).padStart(2, '0')}` }));
}

function formatarAvaliacao(candidato: CandidatoModelo): string {
  if (typeof candidato.mate === 'number') return candidato.mate > 0 ? `mate favorável em ${Math.abs(candidato.mate)}` : `risco de mate em ${Math.abs(candidato.mate)}`;
  if (typeof candidato.avaliacaoCp === 'number') {
    const valor = candidato.avaliacaoCp / 100;
    return `${valor >= 0 ? '+' : ''}${valor.toFixed(2)}`;
  }
  return 'sem nota';
}

export function promptBase(entrada: EntradaJogada & { candidatos: CandidatoModelo[]; tabuleiro: string }, correcao?: string): { sistema: string; usuario: string } {
  const orientacao = entrada.assistencia === 'puro'
    ? 'Você recebeu todas as jogadas legais. Avalie a posição por conta própria.'
    : entrada.assistencia === 'orientado'
      ? 'O Stockfish 18 forneceu uma lista curta de boas candidatas. Escolha a que melhor combina força e estilo.'
      : 'O Stockfish 18 eliminou jogadas fracas. Escolha somente entre as candidatas de alta qualidade; prioridade absoluta à força da jogada.';
  const sistema = [
    'Você é um enxadrista de nível grande mestre disputando uma partida séria.',
    'Escolha exatamente um código de jogada entre os códigos fornecidos.',
    'Nunca invente uma jogada, nunca altere o código e nunca responda com explicações.',
    'Analise internamente, mas não revele raciocínio, variantes próprias ou comentários.',
    'Responda somente com um objeto JSON válido no formato {"escolha":"J01"}.',
    orientacao
  ].join(' ');
  const linhas = entrada.candidatos.map(candidato => {
    const dados = [`${candidato.codigo}`, `SAN ${candidato.san}`, `UCI ${candidato.uci}`];
    if (entrada.assistencia !== 'puro') {
      dados.push(`avaliação ${formatarAvaliacao(candidato)}`);
      if (candidato.varianteSan?.length) dados.push(`linha ${candidato.varianteSan.join(' ')}`);
    }
    return dados.join(' | ');
  });
  const usuario = [
    correcao ? `CORREÇÃO OBRIGATÓRIA: ${correcao}` : '',
    `Você joga com as ${entrada.cor === 'w' ? 'brancas' : 'pretas'}.`,
    `Estilo desejado: ${entrada.estilo}. O estilo só desempata jogadas de qualidade próxima.`,
    `Modo de apoio: ${entrada.assistencia}.`,
    `FEN: ${entrada.fen}`,
    `Tabuleiro:\n${entrada.tabuleiro}`,
    `PGN recente: ${entrada.pgn ? entrada.pgn.slice(-6000) : '(primeiro lance)'}`,
    `Relógios: brancas ${Math.max(0, Math.round(entrada.tempoBrancas))} ms; pretas ${Math.max(0, Math.round(entrada.tempoPretas))} ms; controle ${entrada.controle}.`,
    'Candidatas permitidas:',
    ...linhas,
    `Esquema obrigatório: {"type":"object","properties":{"escolha":{"type":"string","enum":[${entrada.candidatos.map(candidato => `"${candidato.codigo}"`).join(',')}]}},"required":["escolha"],"additionalProperties":false}`,
    'Devolva um único JSON. Exemplo: {"escolha":"J03"}'
  ].filter(Boolean).join('\n');
  return { sistema, usuario };
}

/**
 * Campo de teto da OpenAI (Chat Completions), conferido na doc oficial em 2026-12-05:
 * https://developers.openai.com/api/reference/resources/chat (Create chat completion): `max_tokens` está obsoleto em favor de
 * `max_completion_tokens` e não é compatível com os modelos da série o; `max_completion_tokens` vale para todos e inclui os
 * tokens de raciocínio.
 */
function ajustarCorpoOpenAI(corpo: Record<string, unknown>): void {
  corpo.max_completion_tokens = corpo.max_tokens;
  delete corpo.max_tokens;
}

export interface PedidoGeracaoModelo {
  cabecalhos: Record<string, string>;
  corpo: Record<string, unknown>;
}

/** O que muda no pedido conforme a família do modelo. */
interface ParametrosDoModelo {
  /** Se `temperature` vai no corpo. */
  temperatura: boolean;
  /** Teto de tokens de saída (`max_tokens` e equivalentes). */
  limiteSaida: number;
  /**
   * O teto foi elevado porque os tokens de raciocínio contam nele. O gasto real por lance não foi medido, então a estimativa de
   * custo mostra só o teto (Ruling R13).
   */
  tetoIncluiRaciocinio: boolean;
  /** Campos a mais no corpo, já com o nome do protocolo. */
  extras: Record<string, unknown>;
}

const TETO_PADRAO = 1024;

/**
 * Anthropic, conferido em 2026-12-05 em https://platform.claude.com/docs/en/build-with-claude/thinking ("Sampling parameters"):
 * nestes modelos, `temperature`, `top_p` ou `top_k` fora do padrão dão 400 em todo pedido, com ou sem raciocínio.
 * A mesma seção diz que a API `2026-10-21` recusa `temperature` em todo modelo; aqui o cabeçalho segue `2023-06-01`.
 */
const ANTHROPIC_SEM_TEMPERATURA = /^claude-(?:fable-|mythos-|opus-5(?:-|$)|opus-4-[78](?:-|$)|sonnet-5(?:-|$)|haiku-5-5(?:-|$))/i;

/**
 * Anthropic, raciocínio, mesma página (tabela por modelo e valor de `thinking`, conferida em 2026-12-05). Os tokens de
 * raciocínio contam no `max_tokens` ("they count toward `max_tokens`"), então o teto de 1024 só serve com o raciocínio desligado:
 * - Opus 5, Sonnet 5 e Haiku 5.5 ligam o raciocínio sem o campo e aceitam `{type: "disabled"}` (Opus 5 e Haiku 5.5 só até o
 *   esforço `high`; sem `output_config` vale o padrão, `high` no Opus 5 e `medium` no Haiku 5.5, segundo
 *   https://platform.claude.com/docs/en/build-with-claude/effort).
 * - Sonnet 5.5 recusa `disabled` com 400; o mais baixo é `{type: "between_tools"}` ("Up-front thinking off at `high` effort or
 *   below"), e sem ferramentas a resposta é só texto.
 * - Opus 5.5, Fable e Mythos não deixam desligar ("Thinking can't be turned off on these models"). Fica o esforço `low`
 *   (`output_config.effort`, doc de effort acima), o remédio que
 *   https://platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting dá para `stop_reason: "max_tokens"`. A doc
 *   não dá um número de teto; o teto segue 1024 (ver o relatório da Tarefa 9).
 * - Opus 4.8 e 4.7 (e os 4.6) já vêm com o raciocínio desligado quando o campo falta: nada a mandar.
 */
function raciocinioAnthropic(id: string): Record<string, unknown> {
  // Id exato ou com a data do snapshot (8 dígitos, como claude-haiku-4-5-20251001). Um id futuro que não está na tabela
  // (claude-opus-5-6, por exemplo) fica sem campo de raciocínio: a doc ainda não diz o que ele aceita.
  if (/^claude-sonnet-5-5(?:-\d{8})?$/i.test(id)) return { thinking: { type: 'between_tools' } };
  if (/^claude-(?:opus-5-5(?:-\d{8})?$|fable-|mythos-)/i.test(id)) return { output_config: { effort: 'low' } };
  if (/^claude-(?:opus-5|sonnet-5|haiku-5-5)(?:-\d{8})?$/i.test(id)) return { thinking: { type: 'disabled' } };
  return {};
}

/**
 * OpenAI, família GPT-6, conferido em 2026-12-05:
 * - https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra.md ("Unsupported parameters"): "When reasoning effort
 *   is not `none`, remove `temperature`, `top_p`, and `top_logprobs`." O mesmo vale para gpt-6.2 em
 *   https://developers.openai.com/api/docs/guides/latest-model.md.
 * - Aceitam `none`: gpt-6-luna e gpt-6.1-terra (páginas https://developers.openai.com/api/docs/models/gpt-6-luna e
 *   .../gpt-6.1-terra) e gpt-6-sol (guia do GPT-6). Com `none` não há raciocínio: a `temperature` fica e o teto 1024 basta.
 * - Não aceitam `none`: gpt-6-astra e gpt-6.1-sol (guia do GPT-6: "use `low` instead") e gpt-6.2-astra e gpt-6.2-sol (guia do
 *   GPT-6.2: "If you currently use `none` or `minimal`, use `low` instead"). O padrão é `medium`; mandamos `low`, o mais baixo
 *   aceito, e tiramos a `temperature`.
 * - https://developers.openai.com/api/docs/guides/reasoning.md ("Allocating space for reasoning"): o teto inclui o raciocínio, e
 *   "OpenAI recommends reserving at least 25,000 tokens for reasoning and outputs". Por isso 25000 nesses modelos.
 * Qualquer outro gpt-6* entra na regra conservadora (sem `none`).
 */
const OPENAI_GPT6 = /^gpt-6(?:[.-]|$)/i;
const OPENAI_GPT6_ACEITA_NONE = /^gpt-6-(?:luna|sol)$|^gpt-6\.1-terra$/i;
const TETO_OPENAI_COM_RACIOCINIO = 25_000;

/** Modelos do StepFun que raciocinam no esforço alto: pedem `reasoning_effort` e um teto de saída maior. */
function stepRaciocinioAlto(provedor: ProvedorInterno, modelo: ModeloAdministrativo): boolean {
  return provedor.tipo === 'stepfun' && (/^step-3\.7/i.test(modelo.id) || /^step-3\.5-flash-2603/i.test(modelo.id));
}

/**
 * Decide, por provedor e modelo, o que varia no pedido de geração: `temperature`, teto de saída e campos de raciocínio.
 * Os campos de `extras` têm o nome do protocolo da regra; por isso cada regra confere o protocolo do modelo.
 * OpenRouter e OpenCode ficam no padrão: a OpenRouter diz que o provedor que não suporta um parâmetro o ignora
 * (https://openrouter.ai/docs/guides/routing/provider-selection, "will ignore unknown parameters", 2026-12-05); a doc do OpenCode
 * Zen não fala disso (ver o relatório da Tarefa 9).
 */
function parametrosDoModelo(provedor: ProvedorInterno, modelo: ModeloAdministrativo): ParametrosDoModelo {
  const chat = modelo.protocolo === 'openai-chat';
  const padrao: ParametrosDoModelo = { temperatura: true, limiteSaida: TETO_PADRAO, tetoIncluiRaciocinio: false, extras: {} };
  if (stepRaciocinioAlto(provedor, modelo)) return { ...padrao, limiteSaida: 4096, extras: chat ? { reasoning_effort: 'high' } : {} };
  if (provedor.tipo === 'stepfun') return { ...padrao, limiteSaida: 2048 };
  if (provedor.tipo === 'openai' && chat && OPENAI_GPT6.test(modelo.id)) {
    if (OPENAI_GPT6_ACEITA_NONE.test(modelo.id)) return { ...padrao, extras: { reasoning_effort: 'none' } };
    return { temperatura: false, limiteSaida: TETO_OPENAI_COM_RACIOCINIO, tetoIncluiRaciocinio: true, extras: { reasoning_effort: 'low' } };
  }
  if (provedor.tipo === 'anthropic' && modelo.protocolo === 'anthropic') {
    return { ...padrao, temperatura: !ANTHROPIC_SEM_TEMPERATURA.test(modelo.id), extras: raciocinioAnthropic(modelo.id) };
  }
  return padrao;
}

/** Teto de tokens de saída do pedido de geração (`max_tokens` e equivalentes). Também base da estimativa de custo (precos.ts). */
export function limiteSaidaPara(provedor: ProvedorInterno, modelo: ModeloAdministrativo): number {
  return parametrosDoModelo(provedor, modelo).limiteSaida;
}

/** Se o teto de saída foi elevado porque o raciocínio conta nele; aí a estimativa de custo mostra só o teto (precos.ts). */
export function tetoIncluiRaciocinio(provedor: ProvedorInterno, modelo: ModeloAdministrativo): boolean {
  return parametrosDoModelo(provedor, modelo).tetoIncluiRaciocinio;
}

export function montarPedidoGeracao(
  provedor: ProvedorInterno,
  modelo: ModeloAdministrativo,
  sistema: string,
  usuario: string,
  tentativa: number
): PedidoGeracaoModelo {
  const h = cabecalhos(provedor);
  const parametros = parametrosDoModelo(provedor, modelo);
  const limiteSaida = parametros.limiteSaida;
  const temperatura = parametros.temperatura ? { temperature: tentativa === 1 ? 0.05 : 0 } : {};
  let corpo: Record<string, unknown>;

  if (modelo.protocolo === 'openai-chat') {
    corpo = {
      model: modelo.id,
      ...temperatura,
      max_tokens: limiteSaida,
      stream: false,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: sistema }, { role: 'user', content: usuario }],
      ...parametros.extras
    };
    if (provedor.tipo === 'openai') ajustarCorpoOpenAI(corpo);
  } else if (modelo.protocolo === 'openai-responses') {
    corpo = {
      model: modelo.id,
      ...temperatura,
      max_output_tokens: limiteSaida,
      input: [{ role: 'system', content: sistema }, { role: 'user', content: usuario }]
    };
  } else if (modelo.protocolo === 'anthropic') {
    h['anthropic-version'] = '2023-06-01';
    corpo = {
      model: modelo.id,
      max_tokens: limiteSaida,
      ...temperatura,
      system: sistema,
      messages: [{ role: 'user', content: usuario }],
      ...parametros.extras
    };
  } else {
    corpo = {
      systemInstruction: { parts: [{ text: sistema }] },
      contents: [{ role: 'user', parts: [{ text: usuario }] }],
      generationConfig: { ...temperatura, maxOutputTokens: limiteSaida, responseMimeType: 'application/json' }
    };
  }
  return { cabecalhos: h, corpo };
}

async function gerarTexto(
  provedor: ProvedorInterno,
  modelo: ModeloAdministrativo,
  sistema: string,
  usuario: string,
  tentativa: number,
  sinal?: AbortSignal
): Promise<string> {
  if (provedor.autenticacao !== 'nenhuma' && !provedor.chave) throw new Error('O provedor selecionado não possui uma chave configurada.');
  const endereco = juntarUrl(provedor.baseUrl, caminhoGeracaoPara(provedor, modelo));
  const pedido = montarPedidoGeracao(provedor, modelo, sistema, usuario, tentativa);
  const resposta = await fetchProtegido(endereco, {
    method: 'POST', headers: pedido.cabecalhos, body: JSON.stringify(pedido.corpo), timeoutMs: provedor.tempoLimiteMs, tipo: provedor.tipo, sinal
  });
  if (resposta.status === 401 || resposta.status === 403) throw new Error(MENSAGEM_CHAVE_RECUSADA);
  if (resposta.status < 200 || resposta.status >= 300) throw new Error(`O provedor respondeu com o código ${resposta.status}.`);
  if (respostaTruncada(resposta.dados, modelo.protocolo)) throw new Error('A resposta do modelo terminou antes de completar o JSON.');
  const texto = textoResposta(resposta.dados, modelo.protocolo);
  if (!texto) throw new Error('O modelo respondeu sem uma escolha legível.');
  return texto.slice(0, 20_000);
}

function melhorDaAnalise(analise: ResultadoStockfish | null, movimentos: Move[]): string {
  if (analise?.melhorJogada) return analise.melhorJogada;
  const primeiro = movimentos[0];
  if (!primeiro) throw new Error('A posição não possui jogadas legais.');
  return `${primeiro.from}${primeiro.to}${primeiro.promotion || ''}`;
}

function perdaDaJogada(analise: ResultadoStockfish | null, jogada: string): number | undefined {
  if (!analise?.linhas.length) return undefined;
  const melhor = analise.linhas[0];
  const escolhida = analise.linhas.find(linha => linha.jogada === jogada);
  if (!escolhida) return undefined;
  return Math.max(0, linhaParaPontuacao(melhor) - linhaParaPontuacao(escolhida));
}

function limiteDeQualidade(assistencia: ModoAssistenciaModelo): number | null {
  if (assistencia === 'regio') return 55;
  if (assistencia === 'orientado') return 140;
  return null;
}

export async function escolherJogada(
  provedor: ProvedorInterno,
  modelo: ModeloAdministrativo,
  entrada: EntradaJogada,
  opcoes: OpcoesEscolha = {}
): Promise<ResultadoEscolhaJogada> {
  const inicio = Date.now();
  if (opcoes.sinal?.aborted) throw new Error('A solicitação foi cancelada.');
  const jogo = new Chess(entrada.fen);
  if (jogo.turn() !== entrada.cor) throw new Error('A cor informada não corresponde à posição atual.');
  const movimentos = jogo.moves({ verbose: true });
  const legaisLista = movimentos.map(movimento => `${movimento.from}${movimento.to}${movimento.promotion || ''}`);
  const legais = new Set(legaisLista);
  if (!legais.size) throw new Error('A posição não possui jogadas legais.');

  const multiPv = Math.max(3, Math.min(12, opcoes.multiPv ?? (entrada.assistencia === 'regio' ? 6 : 10)));
  let analise: ResultadoStockfish | null = opcoes.analisePreparada ?? null;
  if (opcoes.analisePreparada === undefined) {
    try {
      analise = await motorStockfish.analisar(entrada.fen, {
        tempoMs: Math.max(250, Math.min(5000, opcoes.tempoAnaliseMs ?? (entrada.assistencia === 'regio' ? 1800 : entrada.assistencia === 'orientado' ? 1200 : 700))),
        multiPv,
        limitarForca: false,
        sinal: opcoes.sinal
      });
    } catch (erro) {
      if (opcoes.sinal?.aborted) throw new Error('A solicitação foi cancelada.');
      console.error(`[stockfish] Não foi possível preparar as candidatas: ${erro instanceof Error ? erro.message : 'falha desconhecida'}`);
    }
  }

  if (entrada.assistencia !== 'puro' && (!analise || !analise.linhas.length)) {
    throw new Error('O Stockfish não conseguiu preparar candidatas seguras para o modelo.');
  }
  const candidatos = candidatosDoMotor(entrada.fen, movimentos, analise, entrada.assistencia);
  const permitidas = new Set(candidatos.map(candidato => candidato.uci));
  let correcao: string | undefined;
  let ultimaFalha = 'A resposta não continha um código permitido.';
  let ultimaJogadaValida: string | undefined;
  let ultimaPerdaPrevista: number | undefined;
  let tentativasRealizadas = 0;
  const aplicarControleQualidade = opcoes.aplicarControleQualidade ?? true;
  const limiteQualidade = aplicarControleQualidade ? limiteDeQualidade(entrada.assistencia) : null;
  for (let tentativa = 1; tentativa <= 3; tentativa += 1) {
    tentativasRealizadas = tentativa;
    if (opcoes.sinal?.aborted) throw new Error('A solicitação foi cancelada.');
    try {
      const prompt = promptBase({ ...entrada, candidatos, tabuleiro: jogo.ascii() }, correcao);
      const texto = await gerarTexto(provedor, modelo, prompt.sistema, prompt.usuario, tentativa, opcoes.sinal);
      const jogada = extrairEscolha(texto, candidatos, permitidas);
      if (jogada) {
        const copia = new Chess(entrada.fen);
        const movimento = copia.move({ from: jogada.slice(0, 2), to: jogada.slice(2, 4), promotion: jogada[4] || 'q' });
        if (movimento) {
          ultimaJogadaValida = jogada;
          ultimaPerdaPrevista = perdaDaJogada(analise, jogada);
          if (limiteQualidade !== null && typeof ultimaPerdaPrevista === 'number' && ultimaPerdaPrevista > limiteQualidade) {
            ultimaFalha = `A jogada escolhida perderia aproximadamente ${ultimaPerdaPrevista} centipeões em relação à melhor continuação.`;
            correcao = `${ultimaFalha} Escolha uma candidata de qualidade equivalente à primeira linha do motor.`;
            continue;
          }
          return {
            jogada,
            jogadaModelo: jogada,
            tentativas: tentativa,
            usouAlternativa: false,
            ajusteQualidade: false,
            perdaPrevistaCp: ultimaPerdaPrevista,
            latenciaMs: Date.now() - inicio,
            melhorStockfish: melhorDaAnalise(analise, movimentos),
            topStockfish: analise?.linhas.map(linha => linha.jogada).slice(0, multiPv) ?? [],
            assistencia: entrada.assistencia,
            nomeMotor: analise?.nomeMotor
          };
        }
      }
      ultimaFalha = `A saída da tentativa ${tentativa} não escolheu um dos códigos permitidos.`;
    } catch (erro) {
      if (opcoes.sinal?.aborted) throw new Error('A solicitação foi cancelada.');
      ultimaFalha = erro instanceof Error ? erro.message : 'O modelo não respondeu corretamente.';
      if (/chave|autoriz|recusada|acessar o provedor|código 4\d\d/i.test(ultimaFalha)) break;
    }
    correcao = `${ultimaFalha} Responda somente com um destes códigos: ${candidatos.map(candidato => candidato.codigo).join(', ')}.`;
  }

  if (opcoes.sinal?.aborted) throw new Error('A solicitação foi cancelada.');
  if (!analise?.linhas.length) {
    try {
      analise = await motorStockfish.analisar(entrada.fen, {
        tempoMs: Math.max(700, Math.min(3000, opcoes.tempoAnaliseMs ?? 1200)),
        multiPv: 1,
        limitarForca: false,
        sinal: opcoes.sinal
      });
    } catch (erro) {
      if (opcoes.sinal?.aborted) throw new Error('A solicitação foi cancelada.');
      console.error(`[stockfish] Não foi possível produzir a alternativa: ${erro instanceof Error ? erro.message : 'falha desconhecida'}`);
    }
  }
  const alternativa = melhorDaAnalise(analise, movimentos);
  if (opcoes.permitirAlternativa === false) {
    return {
      jogada: alternativa,
      jogadaModelo: ultimaJogadaValida,
      tentativas: tentativasRealizadas,
      usouAlternativa: true,
      ajusteQualidade: Boolean(ultimaJogadaValida),
      perdaPrevistaCp: ultimaPerdaPrevista,
      motivoAlternativa: ultimaFalha,
      latenciaMs: Date.now() - inicio,
      melhorStockfish: alternativa,
      topStockfish: analise?.linhas.map(linha => linha.jogada).slice(0, multiPv) ?? [alternativa],
      assistencia: entrada.assistencia,
      nomeMotor: analise?.nomeMotor
    };
  }
  return {
    jogada: alternativa,
    jogadaModelo: ultimaJogadaValida,
    tentativas: tentativasRealizadas,
    usouAlternativa: true,
    ajusteQualidade: Boolean(ultimaJogadaValida),
    perdaPrevistaCp: ultimaPerdaPrevista,
    motivoAlternativa: ultimaFalha,
    latenciaMs: Date.now() - inicio,
    melhorStockfish: alternativa,
    topStockfish: analise?.linhas.map(linha => linha.jogada).slice(0, multiPv) ?? [alternativa],
    assistencia: entrada.assistencia,
    nomeMotor: analise?.nomeMotor
  };
}

export function linhaParaPontuacao(linha: LinhaPrincipal | undefined): number {
  if (!linha) return -100_000;
  if (typeof linha.mate === 'number') return linha.mate > 0 ? 100_000 - linha.mate : -100_000 - linha.mate;
  return linha.avaliacaoCp ?? 0;
}
