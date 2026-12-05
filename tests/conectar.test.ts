import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROVEDORES_CONECTAVEIS, provedorConectavel } from '../server/conectar';
import { inferir } from '../server/providers';
import type { TipoProvedor } from '../src/types';

// Variáveis que mudam os endereços iniciais em store.ts; um .env local não pode alterar o resultado.
const VARIAVEIS_DE_ENDERECO = [
  'MINIMAX_OPENAI_BASE_URL',
  'MINIMAX_ANTHROPIC_BASE_URL',
  'STEPFUN_BASE_URL',
  'OPENCODE_ZEN_BASE_URL',
  'OPENCODE_GO_BASE_URL',
  'LLAMACPP_BASE_URL'
];

describe('catálogo de provedores conectáveis', () => {
  const guardadas: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const nome of VARIAVEIS_DE_ENDERECO) {
      guardadas[nome] = process.env[nome];
      delete process.env[nome];
    }
  });

  afterEach(() => {
    for (const nome of VARIAVEIS_DE_ENDERECO) {
      if (guardadas[nome] === undefined) delete process.env[nome];
      else process.env[nome] = guardadas[nome];
    }
  });

  it('catálogo tem os 4 tipos novos com endereços fixos', () => {
    const openrouter = provedorConectavel('openrouter');
    expect(openrouter?.baseUrl).toBe('https://openrouter.ai/api/v1');

    const openai = provedorConectavel('openai');
    expect(openai?.baseUrl).toBe('https://api.openai.com/v1');

    const anthropic = provedorConectavel('anthropic');
    expect(anthropic).toMatchObject({
      baseUrl: 'https://api.anthropic.com',
      autenticacao: 'x-api-key',
      caminhoModelos: '/v1/models',
      caminhoGeracao: '/v1/messages'
    });

    const google = provedorConectavel('google');
    expect(google).toMatchObject({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      autenticacao: 'bearer'
    });
  });

  it('só llamacpp tem enderecoEditavel=true', () => {
    const editaveis = PROVEDORES_CONECTAVEIS.filter(p => p.enderecoEditavel).map(p => p.tipo);
    expect(editaveis).toEqual(['llamacpp']);
  });

  it('cada tipo aparece uma vez, com link de chave e sem o tipo personalizado', () => {
    const tipos = PROVEDORES_CONECTAVEIS.map(p => p.tipo);
    expect(new Set(tipos).size).toBe(tipos.length);
    expect(provedorConectavel('personalizado')).toBeUndefined();
    for (const p of PROVEDORES_CONECTAVEIS) {
      expect(p.nome.length).toBeGreaterThan(0);
      expect(p.ondePegarChave).toMatch(/^https:\/\//);
    }
  });

  it('inferir escolhe o protocolo de cada tipo novo', () => {
    expect(inferir('anthropic', 'claude-x')).toBe('anthropic');
    expect(inferir('openai', 'gpt-x')).toBe('openai-chat');
    expect(inferir('openrouter', 'anthropic/claude')).toBe('openai-chat');
    expect(inferir('google', 'gemini-x')).toBe('openai-chat');
  });

  it('presets atuais (minimax-*, stepfun, opencode-*) seguem no catálogo com os mesmos endereços de store.ts iniciais()', () => {
    const esperados: Array<[TipoProvedor, string, string, string, string]> = [
      ['minimax-openai', 'https://api.minimax.io/v1', 'bearer', '/models', '/chat/completions'],
      ['minimax-anthropic', 'https://api.minimax.io/anthropic', 'x-api-key', '/v1/models', '/v1/messages'],
      ['stepfun', 'https://api.stepfun.ai/step_plan/v1', 'bearer', '/models', '/chat/completions'],
      ['opencode-zen', 'https://opencode.ai/zen/v1', 'bearer', '/models', '/chat/completions'],
      ['opencode-go', 'https://opencode.ai/zen/go/v1', 'bearer', '/models', '/chat/completions'],
      ['llamacpp', 'http://127.0.0.1:8085/v1', 'nenhuma', '/models', '/chat/completions']
    ];
    const armazenamento = readFileSync(resolve(process.cwd(), 'server/store.ts'), 'utf8');
    for (const [tipo, baseUrl, autenticacao, caminhoModelos, caminhoGeracao] of esperados) {
      expect(provedorConectavel(tipo), tipo).toMatchObject({ baseUrl, autenticacao, caminhoModelos, caminhoGeracao });
      // Mesmo literal usado como padrão em iniciais(): se um mudar sem o outro, o teste acusa.
      expect(armazenamento, tipo).toContain(`'${baseUrl}'`);
    }
  });
});
