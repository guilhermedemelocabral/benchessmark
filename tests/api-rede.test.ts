import { afterEach, describe, expect, it, vi } from 'vitest';
import { MENSAGEM_SEM_SERVIDOR, listarModelosPublicos, obterEstadoConfiguracao } from '../src/lib/api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api.ts: falha de rede em português', () => {
  it('o "Failed to fetch" do navegador vira a frase em português', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(listarModelosPublicos()).rejects.toThrow(MENSAGEM_SEM_SERVIDOR);
    await expect(obterEstadoConfiguracao()).rejects.toThrow('Não foi possível falar com o servidor.');
  });

  it('erro que não é de rede passa como veio', async () => {
    const abortado = new DOMException('cancelado', 'AbortError');
    vi.stubGlobal('fetch', vi.fn(async () => { throw abortado; }));
    await expect(listarModelosPublicos()).rejects.toBe(abortado);
  });

  it('mensagem do servidor continua sendo a do servidor', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ mensagem: 'Recurso indisponível.' }, { status: 503 })));
    await expect(listarModelosPublicos()).rejects.toThrow('Recurso indisponível.');
  });
});
