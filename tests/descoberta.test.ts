import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buscarModelos } from '../server/providers';
import { fetchProtegido } from '../server/security';
import type { ProvedorInterno } from '../server/store';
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

  it('openrouter pede maximoBytes de 4 MiB (a lista passa de 1 MiB)', async () => {
    falso.mockResolvedValueOnce({ status: 200, dados: { data: [{ id: 'a/b' }] } });
    await buscarModelos(provedor('openrouter', 'https://openrouter.ai/api/v1', '/models', 'bearer'), false);
    expect(falso.mock.calls[0][1].maximoBytes).toBe(4 * 1024 * 1024);
  });

  it('outros tipos ficam com o limite padrão', async () => {
    falso.mockResolvedValueOnce({ status: 200, dados: { data: [{ id: 'a' }] } });
    await buscarModelos(provedor('openai', 'https://api.openai.com/v1', '/models', 'bearer'), false);
    expect(falso.mock.calls[0][1].maximoBytes).toBeUndefined();
  });
});
