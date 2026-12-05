import type { ModeloAdministrativo, PrecoModelo, ProvedorAdministrativo, TipoAutenticacao, TipoProvedor } from '../src/types';
import { ErroHttp } from './limite';
import { precoDoModelo } from './precos';
import { buscarModelos, MENSAGEM_CHAVE_RECUSADA } from './providers';
import { lerBanco, novoId, publico, salvarBanco, type ProvedorInterno } from './store';
import { PROVEDORES_CONECTAVEIS, type ProvedorConectavel } from '../src/lib/provedoresConectaveis';

// A lista mora em src/lib para a tela /conectar importar o mesmo catálogo; o servidor continua expondo os mesmos nomes.
export { PROVEDORES_CONECTAVEIS, type ProvedorConectavel };

export function provedorConectavel(tipo: TipoProvedor): ProvedorConectavel | undefined {
  return PROVEDORES_CONECTAVEIS.find(p => p.tipo === tipo);
}

/** Quantos modelos a primeira conexão libera, no máximo. */
const MAXIMO_LIBERADOS_NA_CONEXAO = 6;
/** Quantos libera quando nenhum sugerido veio na lista do provedor. */
const LIBERADOS_SEM_SUGERIDOS = 3;

/**
 * Modelos que a primeira conexão de cada tipo libera sozinha, para o dono jogar sem passos manuais. A ordem é a prioridade:
 * o primeiro que o provedor listar vira o padrão. Lista curta, mantida à mão, com barato e forte misturados.
 * Sem llama.cpp: os modelos dele são os do servidor local, e `liberarSugeridos` libera o que ele expuser.
 *
 * Conferida em 2026-12-05. Todo id existe nessa data no catálogo indicado (nada de id de memória):
 * - openrouter: https://openrouter.ai/api/v1/models (ids `autor/modelo`).
 * - openai: models.dev (`openai`) e as páginas https://developers.openai.com/api/docs/models/<id> (gpt-6-luna, gpt-6.1-terra,
 *   gpt-6.2-sol, gpt-6.2-astra: Chat Completions "Supported").
 * - anthropic: models.dev (`anthropic`), https://platform.claude.com/docs/en/about-claude/models/overview e
 *   https://platform.claude.com/docs/en/about-claude/model-deprecations (os quatro "Active").
 * - google: models.dev (`google`) e https://ai.google.dev/gemini-api/docs/models.
 * - minimax-openai e minimax-anthropic: models.dev (`minimax`) e a doc "List Models" de https://platform.minimax.io/docs
 *   (as duas devolvem os mesmos três ids de linguagem).
 * - stepfun: models.dev (`stepfun-ai-step-plan`, mesmo endereço do Step Plan) e a doc do Step Plan em platform.stepfun.ai.
 * - opencode-zen e opencode-go: GET https://opencode.ai/zen/v1/models e https://opencode.ai/zen/go/v1/models, que respondem sem
 *   chave, mais models.dev (`opencode` e `opencode-go`).
 *
 * Só entra modelo que o pedido de `montarPedidoGeracao` consegue chamar, segundo a doc oficial de cada provedor (regras e URLs em
 * `parametrosDoModelo`, server/providers.ts, desde a Tarefa 9):
 * - OpenAI: gpt-6-luna e gpt-6.1-terra vão com `reasoning_effort: none` (com `temperature`, teto 1024); gpt-6.2-sol e
 *   gpt-6.2-astra não aceitam `none` e vão com `low`, sem `temperature` e teto 25000.
 * - Anthropic: haiku-5-5 vai com `thinking: disabled` e sonnet-5-5 com `thinking: between_tools`; opus-4-8 já não raciocina sem
 *   o campo. Os três vão sem `temperature`. sonnet-4-6 fica como reserva (aceita `temperature` e não raciocina sem o campo).
 *   Fora: opus-5-5, Fable e Mythos, que não deixam desligar o raciocínio, e a doc não diz que teto basta; opus-5, que com o
 *   raciocínio desligado às vezes põe tags XML internas no texto (doc de thinking); e haiku-4-5-20251001, cuja aposentadoria
 *   "não antes de 15/10/2026" já está vencida.
 * - OpenCode: o protocolo que `inferir` escolhe para o id tem de estar entre as APIs que o modelo declara, e `temperature`
 *   tem de ser aceita (campos `api` e `capabilities.temperature` da lista ao vivo).
 */
export const MODELOS_SUGERIDOS: Partial<Record<TipoProvedor, readonly string[]>> = {
  openrouter: [
    // O primeiro vira o padrão. DeepSeek na frente (Ruling R15): nesta rota o Haiku ainda leva temperature e o teto de 1024 tokens.
    'deepseek/deepseek-v4.1-flash', // barato; conferido no catálogo da OpenRouter em 2026-12-05
    'anthropic/claude-haiku-5.5', // barato
    'google/gemini-3.8-flash',
    'minimax/minimax-m4',
    'anthropic/claude-sonnet-5.5', // forte
    'openai/gpt-6.2-sol' // forte
  ],
  openai: [
    'gpt-6-luna', // barato
    'gpt-6.1-terra',
    'gpt-6.2-sol',
    'gpt-6.2-astra' // o mais forte
  ],
  anthropic: [
    'claude-haiku-5-5', // barato
    'claude-sonnet-5-5',
    'claude-opus-4-8', // forte
    'claude-sonnet-4-6'
  ],
  google: [
    'gemini-3.5-flash-lite', // barato
    'gemini-3.8-flash',
    'gemini-4-hydrogen',
    'gemini-4-neon' // forte
  ],
  'minimax-openai': ['MiniMax-M3', 'MiniMax-M3.1-Flash', 'MiniMax-M4'],
  'minimax-anthropic': ['MiniMax-M3', 'MiniMax-M3.1-Flash', 'MiniMax-M4'],
  stepfun: ['step-3.7-flash', 'step-3.5-flash-2603', 'step-3.5-flash', 'step-5'],
  'opencode-zen': [
    'claude-haiku-4-5', // barato
    'deepseek-v4.1-flash', // barato
    'glm-5.3-flash', // barato
    'minimax-m3',
    'deepseek-v4-pro',
    'claude-sonnet-4-6' // forte
  ],
  'opencode-go': ['deepseek-v4.1-flash', 'glm-5.3-flash', 'hy4-flash', 'minimax-m3', 'deepseek-v4-pro']
};

/** O Google nomeia os modelos `models/<id>` no catálogo nativo e a doc da camada OpenAI-compatível não mostra a resposta de /models: vale com ou sem o prefixo. */
function semPrefixoModels(id: string): string {
  return id.startsWith('models/') ? id.slice('models/'.length) : id;
}

/** Custo para ordenar: entrada + saída, em US$ por milhão de tokens. `null` se o preço não existe ou não faz sentido (a OpenRouter lista o roteador automático com preço negativo). */
function custoDoModelo(preco: PrecoModelo | null | undefined): number | null {
  if (!preco || !(preco.entradaUsdPorMilhao >= 0) || !(preco.saidaUsdPorMilhao >= 0)) return null;
  const custo = preco.entradaUsdPorMilhao + preco.saidaUsdPorMilhao;
  return Number.isFinite(custo) ? custo : null;
}

function idsParaLiberar(tipo: TipoProvedor, modelos: ModeloAdministrativo[], preco?: (tipo: TipoProvedor, id: string) => PrecoModelo | null): string[] {
  const listados = new Map(modelos.map(m => [semPrefixoModels(m.id), m.id]));
  const sugeridos = (MODELOS_SUGERIDOS[tipo] ?? []).flatMap(id => listados.get(semPrefixoModels(id)) ?? []);
  if (sugeridos.length) return sugeridos.slice(0, MAXIMO_LIBERADOS_NA_CONEXAO);

  // Nenhum sugerido veio: os de menor custo entre os de preço conhecido; sem preço nenhum, os primeiros da lista.
  const comPreco = modelos.flatMap(m => {
    const custo = custoDoModelo(preco?.(tipo, m.id));
    return custo === null ? [] : [{ id: m.id, custo }];
  });
  if (comPreco.length) return comPreco.sort((a, b) => a.custo - b.custo).slice(0, LIBERADOS_SEM_SUGERIDOS).map(m => m.id);
  return modelos.slice(0, LIBERADOS_SEM_SUGERIDOS).map(m => m.id);
}

/**
 * Libera os modelos sugeridos do tipo (até 6) e marca o primeiro como padrão. Sem nenhum sugerido na lista do provedor, libera os 3
 * de menor custo entre os de preço conhecido, ou os 3 primeiros se não houver preço. Função pura.
 * Só age na primeira conexão: se o dono já tem algum modelo liberado, devolve a lista como veio.
 */
export function liberarSugeridos(
  tipo: TipoProvedor,
  modelos: ModeloAdministrativo[],
  preco?: (tipo: TipoProvedor, id: string) => PrecoModelo | null
): ModeloAdministrativo[] {
  if (modelos.some(m => m.liberado)) return modelos;
  const ids = idsParaLiberar(tipo, modelos, preco);
  if (!ids.length) return modelos;
  return modelos.map(m => ({ ...m, liberado: ids.includes(m.id), padrao: m.id === ids[0] }));
}

const TEMPO_LIMITE_PADRAO_MS = 30_000;
const HOSTS_LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Aceita espaço ou quebra de linha só nas pontas (vem junto ao copiar); no meio, a chave quebraria o cabeçalho HTTP. */
function limparChave(entrada: string): string {
  const chave = entrada.trim();
  // Só ASCII visível (0x21 a 0x7e): sem espaço, controle (inclui \r e \n) nem acento.
  if (/[^\x21-\x7e]/.test(chave)) {
    throw new ErroHttp(400, 'A chave tem espaço, quebra de linha ou caractere estranho no meio. Cole só a chave, sem nada ao redor.');
  }
  return chave;
}

/** Endereço normalizado (sem barra final, consulta ou âncora) se for loopback em http(s); senão `null`. */
function enderecoLoopback(texto: string): string | null {
  let url: URL;
  try { url = new URL(texto.trim()); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (!HOSTS_LOOPBACK.has(url.hostname)) return null;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

function resolverEndereco(catalogo: ProvedorConectavel, informado: string | undefined, anterior: ProvedorInterno | undefined): string {
  const pedido = informado?.trim();
  if (!catalogo.enderecoEditavel) {
    if (pedido) throw new ErroHttp(400, `O endereço de ${catalogo.nome} é fixo. Cole só a chave.`);
    return catalogo.baseUrl;
  }
  if (pedido) {
    const valido = enderecoLoopback(pedido);
    if (!valido) throw new ErroHttp(400, `O endereço de ${catalogo.nome} precisa ser deste computador (127.0.0.1, ::1 ou localhost).`);
    return valido;
  }
  // Sem endereço novo: mantém o que o dono já tinha, desde que ainda seja local.
  return (anterior && enderecoLoopback(anterior.baseUrl)) || catalogo.baseUrl;
}

/**
 * Conecta um provedor do catálogo colando só a chave. Valida com um provedor temporário em memória, sem catálogo de reserva,
 * e só grava se o provedor não recusar a chave. Reconectar um tipo que já existe troca a chave no mesmo registro e preserva
 * `liberado`/`padrao` dos modelos (normalizarModelos usa os modelos anteriores). Na primeira conexão, quando nenhum modelo está
 * liberado, `liberarSugeridos` libera os sugeridos; com algum liberado, a escolha do dono não é tocada.
 */
export async function conectarComChave(
  entrada: { tipo: TipoProvedor; chave: string; baseUrl?: string },
  deps: { buscar?: typeof buscarModelos } = {}
): Promise<{ provedor: ProvedorAdministrativo; aviso?: string }> {
  const buscar = deps.buscar ?? buscarModelos;
  const catalogo = provedorConectavel(entrada.tipo);
  if (!catalogo) throw new ErroHttp(400, 'Esse tipo de provedor não pode ser conectado por aqui.');
  const chave = limparChave(entrada.chave);
  if (!chave && catalogo.autenticacao !== 'nenhuma') throw new ErroHttp(400, `Cole a chave de acesso de ${catalogo.nome}.`);

  const anterior = lerBanco().provedores.find(p => p.tipo === catalogo.tipo);
  const baseUrl = resolverEndereco(catalogo, entrada.baseUrl, anterior);
  // Sem chave o llama.cpp fica sem autenticação; com chave (llama-server --api-key) usa bearer.
  const autenticacao: TipoAutenticacao = catalogo.autenticacao === 'nenhuma' && chave ? 'bearer' : catalogo.autenticacao;
  const candidato: ProvedorInterno = {
    ...anterior,
    id: anterior?.id ?? novoId(),
    nome: anterior?.nome ?? catalogo.nome,
    tipo: catalogo.tipo,
    baseUrl,
    ativo: true,
    autenticacao,
    caminhoModelos: catalogo.caminhoModelos,
    caminhoGeracao: catalogo.caminhoGeracao,
    tempoLimiteMs: anterior?.tempoLimiteMs ?? TEMPO_LIMITE_PADRAO_MS,
    modelos: anterior?.modelos ?? [],
    chave: chave || undefined,
    atualizadoEm: new Date().toISOString()
  };

  let modelos: ModeloAdministrativo[] = candidato.modelos;
  let aviso: string | undefined;
  try {
    modelos = (await buscar(candidato, false)).modelos;
  } catch (erro) {
    if (erro instanceof Error && erro.message === MENSAGEM_CHAVE_RECUSADA) {
      throw new ErroHttp(401, `Chave recusada por ${catalogo.nome}. Confira se copiou a chave inteira e tente de novo.`);
    }
    const oQue = chave ? 'a chave' : 'a conexão';
    // Sem lista guardada (primeira conexão), não há modelo para jogar: a "primeira jogada" nunca viria.
    aviso = modelos.length
      ? `Não deu para conferir ${oQue} agora; ela será testada na primeira jogada.`
      : `Não deu para conferir ${oQue} agora, e a lista de modelos não veio. Abra a Administração e clique em "Buscar modelos", ou tente conectar de novo.`;
  }

  // O id foi decidido antes do await. Se outra chamada do mesmo tipo gravou nesse intervalo (duplo envio), reaproveita o registro dela.
  const banco = lerBanco();
  const indice = banco.provedores.findIndex(p => p.tipo === candidato.tipo);
  // Primeira conexão (nenhum modelo liberado): libera os sugeridos; sem nenhum sugerido na lista, os 3 mais baratos entre os de preço conhecido.
  const registro: ProvedorInterno = {
    ...candidato,
    id: indice >= 0 ? banco.provedores[indice].id : candidato.id,
    modelos: liberarSugeridos(candidato.tipo, modelos, precoDoModelo)
  };
  if (indice >= 0) banco.provedores[indice] = registro;
  else banco.provedores.push(registro);
  salvarBanco(banco);
  return aviso ? { provedor: publico(registro), aviso } : { provedor: publico(registro) };
}

/**
 * Apaga a chave e desativa o provedor, mantendo a lista de modelos (e o que o dono liberou) para uma reconexão futura.
 * O PATCH da administração não serve: chave vazia ali mantém a antiga.
 */
export function desconectarProvedor(id: string): ProvedorAdministrativo {
  const banco = lerBanco();
  const provedor = banco.provedores.find(p => p.id === id);
  if (!provedor) throw new ErroHttp(404, 'Provedor não encontrado.');
  delete provedor.chave;
  provedor.ativo = false;
  provedor.atualizadoEm = new Date().toISOString();
  salvarBanco(banco);
  return publico(provedor);
}
