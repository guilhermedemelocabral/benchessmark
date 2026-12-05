import type { TipoAutenticacao, TipoProvedor } from '../src/types';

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
