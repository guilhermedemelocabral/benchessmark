import type { ModeloAdministrativo, ProvedorAdministrativo, TipoAutenticacao, TipoProvedor } from '../src/types';
import { ErroHttp } from './limite';
import { buscarModelos, MENSAGEM_CHAVE_RECUSADA } from './providers';
import { lerBanco, novoId, publico, salvarBanco, type ProvedorInterno } from './store';

/**
 * Provedor que o dono do servidor pode conectar colando só a chave.
 * Os endereços são fixos (iguais aos padrões de iniciais() em store.ts, sem variável de ambiente),
 * exceto no llama.cpp local, cujo endereço o dono edita.
 */
export interface ProvedorConectavel {
  tipo: TipoProvedor;
  nome: string;
  baseUrl: string;
  autenticacao: TipoAutenticacao;
  caminhoModelos: string;
  caminhoGeracao: string;
  /** Página oficial onde se cria a chave de API. */
  ondePegarChave: string;
  enderecoEditavel: boolean;
}

export const PROVEDORES_CONECTAVEIS: readonly ProvedorConectavel[] = [
  {
    tipo: 'openrouter',
    nome: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    autenticacao: 'bearer',
    caminhoModelos: '/models',
    caminhoGeracao: '/chat/completions',
    ondePegarChave: 'https://openrouter.ai/keys',
    enderecoEditavel: false
  },
  {
    tipo: 'openai',
    nome: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    autenticacao: 'bearer',
    caminhoModelos: '/models',
    caminhoGeracao: '/chat/completions',
    ondePegarChave: 'https://platform.openai.com/api-keys',
    enderecoEditavel: false
  },
  {
    tipo: 'anthropic',
    nome: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    autenticacao: 'x-api-key',
    caminhoModelos: '/v1/models',
    caminhoGeracao: '/v1/messages',
    ondePegarChave: 'https://platform.claude.com/keys/api-keys',
    enderecoEditavel: false
  },
  {
    tipo: 'google',
    nome: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    autenticacao: 'bearer',
    caminhoModelos: '/models',
    caminhoGeracao: '/chat/completions',
    ondePegarChave: 'https://aistudio.google.com/apikey',
    enderecoEditavel: false
  },
  {
    tipo: 'minimax-openai',
    nome: 'MiniMax · formato OpenAI',
    baseUrl: 'https://api.minimax.io/v1',
    autenticacao: 'bearer',
    caminhoModelos: '/models',
    caminhoGeracao: '/chat/completions',
    ondePegarChave: 'https://platform.minimax.io/console/keys',
    enderecoEditavel: false
  },
  {
    tipo: 'minimax-anthropic',
    nome: 'MiniMax · formato Anthropic',
    baseUrl: 'https://api.minimax.io/anthropic',
    autenticacao: 'x-api-key',
    caminhoModelos: '/v1/models',
    caminhoGeracao: '/v1/messages',
    ondePegarChave: 'https://platform.minimax.io/console/keys',
    enderecoEditavel: false
  },
  {
    tipo: 'stepfun',
    nome: 'StepFun · Step Plan',
    baseUrl: 'https://api.stepfun.ai/step_plan/v1',
    autenticacao: 'bearer',
    caminhoModelos: '/models',
    caminhoGeracao: '/chat/completions',
    ondePegarChave: 'https://platform.stepfun.ai/interface-key',
    enderecoEditavel: false
  },
  {
    tipo: 'opencode-zen',
    nome: 'OpenCode Zen',
    baseUrl: 'https://opencode.ai/zen/v1',
    autenticacao: 'bearer',
    caminhoModelos: '/models',
    caminhoGeracao: '/chat/completions',
    ondePegarChave: 'https://opencode.ai/auth',
    enderecoEditavel: false
  },
  {
    tipo: 'opencode-go',
    nome: 'OpenCode Go',
    baseUrl: 'https://opencode.ai/zen/go/v1',
    autenticacao: 'bearer',
    caminhoModelos: '/models',
    caminhoGeracao: '/chat/completions',
    ondePegarChave: 'https://opencode.ai/auth',
    enderecoEditavel: false
  },
  {
    tipo: 'llamacpp',
    nome: 'llama.cpp local',
    baseUrl: 'http://127.0.0.1:8085/v1',
    // Sem chave por padrão; o llama-server só exige uma se for iniciado com --api-key.
    autenticacao: 'nenhuma',
    caminhoModelos: '/models',
    caminhoGeracao: '/chat/completions',
    ondePegarChave: 'https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md',
    enderecoEditavel: true
  }
];

export function provedorConectavel(tipo: TipoProvedor): ProvedorConectavel | undefined {
  return PROVEDORES_CONECTAVEIS.find(p => p.tipo === tipo);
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
 * `liberado`/`padrao` dos modelos (normalizarModelos usa os modelos anteriores).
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
    aviso = `Não deu para conferir ${chave ? 'a chave' : 'a conexão'} agora; ela será testada na primeira jogada.`;
  }

  // O id foi decidido antes do await. Se outra chamada do mesmo tipo gravou nesse intervalo (duplo envio), reaproveita o registro dela.
  const banco = lerBanco();
  const indice = banco.provedores.findIndex(p => p.tipo === candidato.tipo);
  const registro: ProvedorInterno = { ...candidato, id: indice >= 0 ? banco.provedores[indice].id : candidato.id, modelos };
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
