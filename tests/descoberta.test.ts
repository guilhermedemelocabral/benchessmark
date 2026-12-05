import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { conectarComChave } from '../server/conectar';
import { ErroHttp } from '../server/limite';
import { buscarModelos, MENSAGEM_CHAVE_RECUSADA } from '../server/providers';
import { fetchProtegido } from '../server/security';
import { configurarPastaDados, lerBanco, type ProvedorInterno } from '../server/store';
import type { TipoProvedor } from '../src/types';

// A descoberta de modelos fala com a rede só por fetchProtegido; aqui ele é trocado por um falso.
vi.mock('../server/security', async importarOriginal => ({
  ...(await importarOriginal<typeof import('../server/security')>()),
  fetchProtegido: vi.fn()
}));

const falso = vi.mocked(fetchProtegido);

function provedor(tipo: TipoProvedor, baseUrl: string, caminhoModelos: string, autenticacao: ProvedorInterno['autenticacao']): ProvedorInterno {
  return {
    id: `teste-${tipo}`,
    nome: tipo,
    tipo,
    baseUrl,
    ativo: true,
    autenticacao,
    caminhoModelos,
    caminhoGeracao: '/x',
    tempoLimiteMs: 30000,
    modelos: [],
    chave: 'sk-abc'
  };
}

const anthropic = () => provedor('anthropic', 'https://api.anthropic.com', '/v1/models', 'x-api-key');

describe('descoberta de modelos: Anthropic', () => {
  beforeEach(() => {
    falso.mockReset();
  });

  it('segue has_more/last_id com limit=1000 e after_id, e junta as páginas', async () => {
    falso
      .mockResolvedValueOnce({ status: 200, dados: { data: [{ id: 'claude-a' }], has_more: true, last_id: 'claude-a' } })
      .mockResolvedValueOnce({ status: 200, dados: { data: [{ id: 'claude-b' }], has_more: false, last_id: 'claude-b' } });

    const { modelos, usouFallback } = await buscarModelos(anthropic(), false);

    expect(modelos.map(m => m.id)).toEqual(['claude-a', 'claude-b']);
    expect(usouFallback).toBe(false);
    expect(falso).toHaveBeenCalledTimes(2);
    expect(falso.mock.calls[0][0]).toBe('https://api.anthropic.com/v1/models?limit=1000');
    expect(falso.mock.calls[1][0]).toBe('https://api.anthropic.com/v1/models?limit=1000&after_id=claude-a');
  });

  it('manda anthropic-version e X-Api-Key na listagem', async () => {
    falso.mockResolvedValueOnce({ status: 200, dados: { data: [{ id: 'claude-a' }], has_more: false, last_id: 'claude-a' } });
    await buscarModelos(anthropic(), false);
    expect(falso.mock.calls[0][1].headers).toMatchObject({ 'anthropic-version': '2023-06-01', 'X-Api-Key': 'sk-abc' });
  });

  it('para em 5 páginas, mesmo que o provedor continue dizendo has_more', async () => {
    let n = 0;
    falso.mockImplementation(async () => {
      n += 1;
      return { status: 200, dados: { data: [{ id: `claude-${n}` }], has_more: true, last_id: `claude-${n}` } };
    });
    const { modelos } = await buscarModelos(anthropic(), false);
    expect(falso).toHaveBeenCalledTimes(5);
    expect(modelos).toHaveLength(5);
  });

  it('has_more sem last_id não vira laço infinito', async () => {
    falso.mockResolvedValue({ status: 200, dados: { data: [{ id: 'claude-a' }], has_more: true } });
    const { modelos } = await buscarModelos(anthropic(), false);
    expect(falso).toHaveBeenCalledTimes(1);
    expect(modelos.map(m => m.id)).toEqual(['claude-a']);
  });

  it('401 numa página vira "chave recusada"', async () => {
    falso.mockResolvedValueOnce({ status: 401, dados: {} });
    await expect(buscarModelos(anthropic(), false)).rejects.toThrow(/chave de acesso foi recusada/i);
  });

  it('outros tipos pedem uma página só, sem query', async () => {
    falso.mockResolvedValueOnce({ status: 200, dados: { data: [{ id: 'gpt-x' }], has_more: true, last_id: 'gpt-x' } });
    await buscarModelos(provedor('openai', 'https://api.openai.com/v1', '/models', 'bearer'), false);
    expect(falso).toHaveBeenCalledTimes(1);
    expect(falso.mock.calls[0][0]).toBe('https://api.openai.com/v1/models');
  });
});

describe('descoberta de modelos: limite de resposta', () => {
  beforeEach(() => {
    falso.mockReset();
  });

  it('openrouter pede maximoBytes de 4 MiB na lista de modelos (ela passa de 1 MiB)', async () => {
    falso.mockResolvedValue({ status: 200, dados: { data: [{ id: 'a/b' }] } });
    await buscarModelos(provedor('openrouter', 'https://openrouter.ai/api/v1', '/models', 'bearer'), false);
    const lista = falso.mock.calls.find(([endereco]) => endereco.endsWith('/models'));
    expect(lista?.[1].maximoBytes).toBe(4 * 1024 * 1024);
  });

  it('outros tipos ficam com o limite padrão', async () => {
    falso.mockResolvedValueOnce({ status: 200, dados: { data: [{ id: 'a' }] } });
    await buscarModelos(provedor('openai', 'https://api.openai.com/v1', '/models', 'bearer'), false);
    expect(falso.mock.calls[0][1].maximoBytes).toBeUndefined();
  });
});

const openrouter = () => provedor('openrouter', 'https://openrouter.ai/api/v1', '/models', 'bearer');

/** A OpenRouter lista /models sem autenticação (200 mesmo sem chave); só /key (401 sem chave válida) prova a chave. */
function respostasOpenRouter(statusDaChave: number) {
  return async (endereco: string) => endereco.endsWith('/key')
    ? { status: statusDaChave, dados: statusDaChave === 200 ? { data: { label: 'sk-or-v1-abc' } } : { error: { message: 'User not found.', code: statusDaChave } } }
    : { status: 200, dados: { data: [{ id: 'openai/gpt-x' }, { id: 'anthropic/claude-x' }] } };
}

describe('descoberta de modelos: OpenRouter confere a chave em /key', () => {
  beforeEach(() => {
    falso.mockReset();
  });

  it('chama /key com a chave em Authorization e só depois lista /models', async () => {
    falso.mockImplementation(respostasOpenRouter(200));
    const { modelos } = await buscarModelos(openrouter(), false);
    expect(modelos.map(m => m.id)).toEqual(['anthropic/claude-x', 'openai/gpt-x']);
    expect(falso.mock.calls.map(([endereco]) => endereco)).toEqual([
      'https://openrouter.ai/api/v1/key',
      'https://openrouter.ai/api/v1/models'
    ]);
    expect(falso.mock.calls[0][1].headers).toMatchObject({ Authorization: 'Bearer sk-abc' });
  });

  it.each([401, 403])('/key com %i → MENSAGEM_CHAVE_RECUSADA e nem lista os modelos', async status => {
    falso.mockImplementation(respostasOpenRouter(status));
    await expect(buscarModelos(openrouter(), false)).rejects.toThrow(MENSAGEM_CHAVE_RECUSADA);
    expect(falso).toHaveBeenCalledTimes(1);
  });

  it('/key com 500 → erro do provedor (não é "chave recusada") e nem lista os modelos', async () => {
    falso.mockImplementation(respostasOpenRouter(500));
    const erro = await buscarModelos(openrouter(), false).catch(e => e);
    expect(erro).toBeInstanceOf(Error);
    expect(erro.message).toMatch(/código 500/);
    expect(erro.message).not.toBe(MENSAGEM_CHAVE_RECUSADA);
    expect(falso).toHaveBeenCalledTimes(1);
  });

  it('outros tipos com bearer (openai) não chamam /key', async () => {
    falso.mockResolvedValue({ status: 200, dados: { data: [{ id: 'gpt-x' }] } });
    await buscarModelos(provedor('openai', 'https://api.openai.com/v1', '/models', 'bearer'), false);
    expect(falso.mock.calls.map(([endereco]) => endereco)).toEqual(['https://api.openai.com/v1/models']);
  });
});

describe('conectar OpenRouter com a descoberta de verdade (fetch falso)', () => {
  let pasta: string;

  beforeEach(() => {
    falso.mockReset();
    pasta = mkdtempSync(join(tmpdir(), 'descoberta-chess-'));
    configurarPastaDados(pasta);
  });

  afterEach(() => {
    configurarPastaDados(null);
    rmSync(pasta, { recursive: true, force: true });
  });

  it('/key devolve 401 → conexão recusada (401 "chave recusada") e nada é gravado', async () => {
    falso.mockImplementation(respostasOpenRouter(401));
    const antes = JSON.stringify(lerBanco());
    const erro = await conectarComChave({ tipo: 'openrouter', chave: 'sk-errada' }).catch(e => e);
    expect(erro).toBeInstanceOf(ErroHttp);
    expect(erro.status).toBe(401);
    expect(erro.message).toMatch(/chave recusada/i);
    expect(JSON.stringify(lerBanco())).toBe(antes);
    expect(lerBanco().provedores.some(p => p.tipo === 'openrouter')).toBe(false);
  });

  it('/key com 200 e /models com 200 → grava, ativa e descobre os modelos', async () => {
    falso.mockImplementation(respostasOpenRouter(200));
    const resposta = await conectarComChave({ tipo: 'openrouter', chave: 'sk-certa' });
    expect(resposta.aviso).toBeUndefined();
    expect(resposta.provedor).toMatchObject({ tipo: 'openrouter', ativo: true, chaveConfigurada: true });
    expect(resposta.provedor.modelos.map(m => m.id)).toEqual(['anthropic/claude-x', 'openai/gpt-x']);
    expect(lerBanco().provedores.find(p => p.tipo === 'openrouter')?.chave).toBe('sk-certa');
  });

  it('/key fora do ar (500) → grava e avisa "não deu para conferir"', async () => {
    falso.mockImplementation(respostasOpenRouter(500));
    const resposta = await conectarComChave({ tipo: 'openrouter', chave: 'sk-abc' });
    expect(resposta.aviso).toMatch(/não deu para conferir/i);
    expect(lerBanco().provedores.find(p => p.tipo === 'openrouter')?.chave).toBe('sk-abc');
  });
});
