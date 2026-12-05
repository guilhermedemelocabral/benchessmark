import type { ModeloAdministrativo, ProvedorAdministrativo, TipoAutenticacao } from '../src/types';
import { ErroHttp } from './limite';
import { lerModelosBrutos, MENSAGEM_CHAVE_RECUSADA, normalizarModelos } from './providers';
import { juntarUrl, validarEndereco } from './security';
import { lerBanco, novoId, publico, salvarBanco, type ProvedorInterno } from './store';

/**
 * Endpoint próprio (BYOK custom): o dono informa só o endereço base e a chave. O servidor faz GET nos caminhos de lista mais
 * comuns, com cada forma de autenticação, e a forma da resposta diz se o endpoint fala o formato OpenAI ou o Anthropic.
 * Tudo vira um provedor `personalizado`, o mesmo tipo do formulário completo da Administração.
 */

export type FormatoEndpoint = 'openai' | 'anthropic';
type CaminhoModelos = '/models' | '/v1/models';

export interface DescobertaEndpoint {
  baseUrl: string;
  autenticacao: TipoAutenticacao;
  formato: FormatoEndpoint;
  caminhoModelos: CaminhoModelos;
  caminhoGeracao: '/chat/completions' | '/v1/messages';
  modelos: ModeloAdministrativo[];
  /** `http` fora deste computador: a chave vai sem criptografia até o endpoint. */
  semCriptografia: boolean;
}

interface Dependencias {
  /** GET da lista crua; os testes trocam pela resposta que querem. */
  ler?: (provedor: ProvedorInterno) => Promise<unknown>;
}

const TEMPO_LIMITE_DESCOBERTA_MS = 15_000;
const TEMPO_LIMITE_PADRAO_MS = 30_000;
const MAXIMO_MODELOS = 1000;
const CAMINHOS: readonly CaminhoModelos[] = ['/models', '/v1/models'];
const HOSTS_LOCAIS = new Set(['localhost', '127.0.0.1', '[::1]']);

function limparChave(entrada: string): string {
  const chave = entrada.trim();
  if (/[^\x21-\x7e]/.test(chave)) {
    throw new ErroHttp(400, 'A chave tem espaço, quebra de linha ou caractere estranho no meio. Cole só a chave, sem nada ao redor.');
  }
  return chave;
}

/** Endereço sem consulta, âncora nem barra final. A validação de rede (http, rede privada, metadados) fica em `validarEndereco`. */
async function normalizarBase(texto: string): Promise<URL> {
  const bruto = texto.trim();
  if (!bruto) throw new ErroHttp(400, 'Informe o endereço do endpoint, por exemplo https://meu-gateway.exemplo/v1.');
  let url: URL;
  try {
    url = await validarEndereco(bruto, 'personalizado');
  } catch (erro) {
    throw new ErroHttp(400, erro instanceof Error ? erro.message : 'O endereço da API não é válido.');
  }
  url.search = '';
  url.hash = '';
  return url;
}

/** Anthropic lista `{ data: [{ type: "model", id, display_name }], has_more, first_id, last_id }`; OpenAI, `{ object: "list", data: [{ id, object: "model" }] }`. */
function formatoDaLista(dados: unknown): FormatoEndpoint {
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) return 'openai';
  const d = dados as Record<string, unknown>;
  if (typeof d.has_more === 'boolean' || typeof d.first_id === 'string') return 'anthropic';
  const primeiro = Array.isArray(d.data) ? d.data[0] : undefined;
  if (primeiro && typeof primeiro === 'object' && (primeiro as Record<string, unknown>).type === 'model') return 'anthropic';
  return 'openai';
}

function rascunho(baseUrl: string, autenticacao: TipoAutenticacao, chave: string, caminhoModelos: CaminhoModelos): ProvedorInterno {
  return {
    id: 'descoberta',
    nome: 'Endpoint próprio',
    tipo: 'personalizado',
    baseUrl,
    ativo: true,
    autenticacao,
    caminhoModelos,
    caminhoGeracao: '/chat/completions',
    tempoLimiteMs: TEMPO_LIMITE_DESCOBERTA_MS,
    modelos: [],
    chave: chave || undefined
  };
}

export async function descobrirEndpoint(entrada: { baseUrl: string; chave: string }, deps: Dependencias = {}): Promise<DescobertaEndpoint> {
  const ler = deps.ler ?? lerModelosBrutos;
  const chave = limparChave(entrada.chave);
  const url = await normalizarBase(entrada.baseUrl);
  const baseUrl = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  const autenticacoes: TipoAutenticacao[] = chave ? ['bearer', 'x-api-key'] : ['nenhuma'];

  // `juntarUrl` tira o /v1 repetido: com a base terminando em /v1, os dois caminhos dão no mesmo endereço e basta um GET.
  const tentados = new Set<string>();
  let recusada = false;
  for (const caminho of CAMINHOS) {
    const endereco = juntarUrl(baseUrl, caminho);
    if (tentados.has(endereco)) continue;
    tentados.add(endereco);
    for (const autenticacao of autenticacoes) {
      const provedor = rascunho(baseUrl, autenticacao, chave, caminho);
      let dados: unknown;
      try {
        dados = await ler(provedor);
      } catch (erro) {
        if (erro instanceof Error && erro.message === MENSAGEM_CHAVE_RECUSADA) recusada = true;
        continue;
      }
      const formato = formatoDaLista(dados);
      // A lista da Anthropic vem em páginas de 20 por padrão; com mais, pede uma página de até 1000.
      if (formato === 'anthropic' && (dados as Record<string, unknown>).has_more === true) {
        dados = await ler({ ...provedor, caminhoModelos: `${caminho}?limit=${MAXIMO_MODELOS}` }).catch(() => dados);
      }
      const protocolo = formato === 'anthropic' ? 'anthropic' : 'openai-chat';
      const modelos = normalizarModelos(dados, provedor).slice(0, MAXIMO_MODELOS).map(m => ({ ...m, protocolo }) as ModeloAdministrativo);
      if (!modelos.length) continue;
      return {
        baseUrl,
        autenticacao,
        formato,
        caminhoModelos: caminho,
        caminhoGeracao: formato === 'anthropic' ? '/v1/messages' : '/chat/completions',
        modelos,
        semCriptografia: url.protocol === 'http:' && !HOSTS_LOCAIS.has(url.hostname)
      };
    }
  }
  if (recusada) throw new ErroHttp(401, 'O endpoint recusou a chave. Confira se copiou a chave inteira e tente de novo.');
  throw new ErroHttp(502, `Não achei uma lista de modelos em ${[...tentados].join(' nem em ')}. Confira o endereço: normalmente ele termina em /v1.`);
}

/**
 * Refaz a descoberta (não confia no que a tela mandou) e grava um provedor `personalizado` com os modelos marcados.
 * O mesmo endereço base atualiza o registro que já existe, em vez de duplicar.
 */
export async function conectarEndpointProprio(
  entrada: { nome?: string; baseUrl: string; chave: string; liberados: string[] },
  deps: Dependencias = {}
): Promise<{ provedor: ProvedorAdministrativo }> {
  const descoberta = await descobrirEndpoint(entrada, deps);
  const ids = new Set(descoberta.modelos.map(m => m.id));
  const liberados = [...new Set(entrada.liberados)].filter(id => ids.has(id));
  if (!liberados.length) throw new ErroHttp(400, 'Marque ao menos um modelo da lista para as partidas.');
  if (liberados.length !== new Set(entrada.liberados).size) throw new ErroHttp(400, 'Algum modelo marcado não está mais na lista do endpoint. Busque os modelos de novo.');

  const nome = entrada.nome?.trim().slice(0, 60) || new URL(descoberta.baseUrl).host;
  const chave = limparChave(entrada.chave);
  const banco = lerBanco();
  const indice = banco.provedores.findIndex(p => p.tipo === 'personalizado' && p.baseUrl === descoberta.baseUrl);
  const anterior = indice >= 0 ? banco.provedores[indice] : undefined;
  const registro: ProvedorInterno = {
    id: anterior?.id ?? novoId(),
    nome,
    tipo: 'personalizado',
    baseUrl: descoberta.baseUrl,
    ativo: true,
    autenticacao: descoberta.autenticacao,
    caminhoModelos: descoberta.caminhoModelos,
    caminhoGeracao: descoberta.caminhoGeracao,
    tempoLimiteMs: anterior?.tempoLimiteMs ?? TEMPO_LIMITE_PADRAO_MS,
    modelos: descoberta.modelos.map(m => ({ ...m, liberado: liberados.includes(m.id), padrao: m.id === liberados[0] })),
    chave: chave || undefined,
    atualizadoEm: new Date().toISOString()
  };
  if (indice >= 0) banco.provedores[indice] = registro;
  else banco.provedores.push(registro);
  salvarBanco(banco);
  return { provedor: publico(registro) };
}
