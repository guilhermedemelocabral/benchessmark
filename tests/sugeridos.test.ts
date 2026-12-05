import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { conectarComChave, liberarSugeridos, MODELOS_SUGERIDOS, PROVEDORES_CONECTAVEIS } from '../server/conectar';
import { buscarModelos, normalizarModelos } from '../server/providers';
import { configurarPastaDados, lerBanco, salvarBanco } from '../server/store';
import type { ModeloAdministrativo, PrecoModelo, TipoProvedor } from '../src/types';

function modelo(id: string, extra: Partial<ModeloAdministrativo> = {}): ModeloAdministrativo {
  return { id, nome: id, protocolo: 'openai-chat', liberado: false, disponivel: true, manual: false, padrao: false, ...extra };
}

const liberados = (lista: ModeloAdministrativo[]): string[] => lista.filter(m => m.liberado).map(m => m.id);
const padroes = (lista: ModeloAdministrativo[]): string[] => lista.filter(m => m.padrao).map(m => m.id);

/** Os sugeridos de um tipo; falha alto se a lista sumir, em vez de testar com `undefined`. */
function sugeridosDe(tipo: TipoProvedor): readonly string[] {
  const lista = MODELOS_SUGERIDOS[tipo];
  if (!lista?.length) throw new Error(`MODELOS_SUGERIDOS sem lista para ${tipo}`);
  return lista;
}

const precoUsd = (entrada: number, saida: number): PrecoModelo => ({ entradaUsdPorMilhao: entrada, saidaUsdPorMilhao: saida });

describe('liberarSugeridos', () => {
  it('libera os sugeridos presentes, até 6, e marca o primeiro como padrão', () => {
    const sugeridos = sugeridosDe('openrouter');
    const outros = Array.from({ length: 30 }, (_, i) => modelo(`outro/modelo-${i}`));
    // Ordem do provedor embaralhada e invertida: o padrão segue a ordem da lista sugerida, não a da resposta.
    const lista = [...outros.slice(0, 15), ...[...sugeridos].reverse().map(id => modelo(id)), ...outros.slice(15)];

    const resultado = liberarSugeridos('openrouter', lista);

    expect(liberados(resultado).sort()).toEqual([...sugeridos].sort());
    expect(liberados(resultado).length).toBeLessThanOrEqual(6);
    expect(padroes(resultado)).toEqual([sugeridos[0]]);
    expect(resultado.map(m => m.id)).toEqual(lista.map(m => m.id));
    // Função pura: a lista de entrada continua como veio.
    expect(lista.some(m => m.liberado || m.padrao)).toBe(false);
  });

  it('ignora sugeridos que o provedor não listou', () => {
    const sugeridos = sugeridosDe('anthropic');
    // O primeiro sugerido não veio na lista; o padrão passa a ser o primeiro que veio.
    const lista = [modelo(sugeridos[1]), modelo('claude-que-nao-esta-na-lista'), modelo(sugeridos[2])];

    const resultado = liberarSugeridos('anthropic', lista);

    expect(liberados(resultado)).toEqual([sugeridos[1], sugeridos[2]]);
    expect(padroes(resultado)).toEqual([sugeridos[1]]);
    // Nada é inventado: o id que o provedor não listou não entra.
    expect(resultado.map(m => m.id)).toEqual(lista.map(m => m.id));
  });

  it('sem sugeridos e com preço: libera os 3 mais baratos', () => {
    const lista = ['a', 'b', 'c', 'd', 'e', 'f'].map(letra => modelo(`x/${letra}`));
    const precos: Record<string, PrecoModelo> = {
      'x/a': precoUsd(5, 25),
      'x/b': precoUsd(0.1, 0.5),
      'x/c': precoUsd(1, 5),
      'x/d': precoUsd(0.3, 1.2),
      'x/e': precoUsd(2, 10)
      // x/f sem preço conhecido
    };
    const consultados: Array<[TipoProvedor, string]> = [];
    const preco = (tipo: TipoProvedor, id: string): PrecoModelo | null => {
      consultados.push([tipo, id]);
      return precos[id] ?? null;
    };

    const resultado = liberarSugeridos('opencode-go', lista, preco);

    expect(liberados(resultado).sort()).toEqual(['x/b', 'x/c', 'x/d']);
    expect(padroes(resultado)).toEqual(['x/b']);
    expect(consultados.every(([tipo]) => tipo === 'opencode-go')).toBe(true);
  });

  it('preço negativo ou inválido não conta como o mais barato', () => {
    // A lista da OpenRouter traz o roteador automático com preço negativo (-1 por token).
    const lista = ['auto', 'caro', 'barato', 'medio', 'nan'].map(id => modelo(`x/${id}`));
    const precos: Record<string, PrecoModelo> = {
      'x/auto': precoUsd(-1_000_000, -1_000_000),
      'x/caro': precoUsd(8, 40),
      'x/barato': precoUsd(0.1, 0.5),
      'x/medio': precoUsd(2, 10),
      'x/nan': precoUsd(Number.NaN, 1)
    };

    const resultado = liberarSugeridos('opencode-go', lista, (_tipo, id) => precos[id] ?? null);

    expect(liberados(resultado).sort()).toEqual(['x/barato', 'x/caro', 'x/medio']);
    expect(padroes(resultado)).toEqual(['x/barato']);
  });

  it('sem sugeridos e sem preço: libera os 3 primeiros e o primeiro é padrão', () => {
    const lista = ['z1', 'z2', 'z3', 'z4', 'z5'].map(id => modelo(id));

    const semPreco = liberarSugeridos('opencode-zen', lista);
    expect(liberados(semPreco)).toEqual(['z1', 'z2', 'z3']);
    expect(padroes(semPreco)).toEqual(['z1']);

    // Catálogo de preços sem nenhum dos modelos (ou sem internet): o mesmo resultado.
    const precoDesconhecido = liberarSugeridos('opencode-zen', lista, () => null);
    expect(liberados(precoDesconhecido)).toEqual(['z1', 'z2', 'z3']);
    expect(padroes(precoDesconhecido)).toEqual(['z1']);
  });

  it('se o dono já tem modelo liberado, não mexe em nada', () => {
    const sugeridos = sugeridosDe('openrouter');
    const lista = [
      modelo('meu/modelo', { liberado: true }),
      modelo(sugeridos[0]),
      modelo(sugeridos[1], { padrao: false }),
      modelo('outro/modelo')
    ];

    expect(liberarSugeridos('openrouter', lista)).toEqual(lista);
    // O preço também não muda nada.
    expect(liberarSugeridos('openrouter', lista, () => precoUsd(0, 0))).toEqual(lista);
  });

  it('lista vazia fica vazia', () => {
    expect(liberarSugeridos('openrouter', [])).toEqual([]);
  });

  it('reconhece o id do Google com ou sem o prefixo models/', () => {
    const sugeridos = sugeridosDe('google');
    const lista = [modelo(`models/${sugeridos[1]}`), modelo('models/gemini-que-nao-esta-na-lista'), modelo(sugeridos[0])];

    const resultado = liberarSugeridos('google', lista);

    // O id fica como o provedor o listou (é ele que vai na chamada de geração).
    expect(liberados(resultado)).toEqual([`models/${sugeridos[1]}`, sugeridos[0]]);
    expect(padroes(resultado)).toEqual([sugeridos[0]]);
  });

  it('llama.cpp não tem lista sugerida: libera o que o servidor local expôs', () => {
    expect(MODELOS_SUGERIDOS.llamacpp).toBeUndefined();
    const resultado = liberarSugeridos('llamacpp', [modelo('qwen-local.gguf')]);
    expect(liberados(resultado)).toEqual(['qwen-local.gguf']);
    expect(padroes(resultado)).toEqual(['qwen-local.gguf']);
  });
});

describe('MODELOS_SUGERIDOS', () => {
  it('cobre todo tipo conectável por chave, menos o llama.cpp local, com 3 a 6 ids sem repetição', () => {
    const esperados = PROVEDORES_CONECTAVEIS.map(p => p.tipo).filter(tipo => tipo !== 'llamacpp').sort();
    expect(Object.keys(MODELOS_SUGERIDOS).sort()).toEqual(esperados);
    for (const [tipo, ids] of Object.entries(MODELOS_SUGERIDOS)) {
      expect(ids.length, tipo).toBeGreaterThanOrEqual(3);
      expect(ids.length, tipo).toBeLessThanOrEqual(6);
      expect(new Set(ids).size, tipo).toBe(ids.length);
      for (const id of ids) expect(id, `${tipo}: ${id}`).toMatch(/^[\w][\w.:/-]*$/);
    }
  });

  it('OpenRouter: o padrão (primeiro sugerido) é o DeepSeek V4.1 Flash, e a lista mantém os demais (Ruling R15)', () => {
    // Na OpenRouter o Haiku ainda leva temperature e o teto de 1024 tokens; o padrão passa a ser o DeepSeek, conferido no catálogo em 2026-12-05.
    expect(MODELOS_SUGERIDOS.openrouter).toEqual([
      'deepseek/deepseek-v4.1-flash',
      'anthropic/claude-haiku-5.5',
      'google/gemini-3.8-flash',
      'minimax/minimax-m4',
      'anthropic/claude-sonnet-5.5',
      'openai/gpt-6.2-sol'
    ]);
  });
});

describe('modelos sugeridos na conexão', () => {
  let pasta: string;

  beforeEach(() => {
    pasta = mkdtempSync(join(tmpdir(), 'sugeridos-chess-'));
    configurarPastaDados(pasta);
  });

  afterEach(() => {
    configurarPastaDados(null);
    rmSync(pasta, { recursive: true, force: true });
  });

  /** Falso de buscarModelos: devolve os ids pedidos, normalizados como a descoberta de verdade faz. */
  function buscaComModelos(...ids: string[]): typeof buscarModelos {
    return async provedor => ({ modelos: normalizarModelos({ data: ids.map(id => ({ id })) }, provedor), usouFallback: false });
  }

  it('primeira conexão libera os sugeridos que o provedor listou e grava o padrão', async () => {
    const sugeridos = sugeridosDe('anthropic');

    const resposta = await conectarComChave(
      { tipo: 'anthropic', chave: 'sk-ant-teste' },
      { buscar: buscaComModelos(...sugeridos, 'claude-outro', 'claude-mais-um') }
    );

    expect(liberados(resposta.provedor.modelos).sort()).toEqual([...sugeridos].sort());
    expect(padroes(resposta.provedor.modelos)).toEqual([sugeridos[0]]);
    const gravado = lerBanco().provedores.find(p => p.tipo === 'anthropic');
    expect(liberados(gravado?.modelos ?? []).sort()).toEqual([...sugeridos].sort());
    expect(padroes(gravado?.modelos ?? [])).toEqual([sugeridos[0]]);
  });

  it('reconectar não mexe na seleção que o dono já fez', async () => {
    const sugeridos = sugeridosDe('anthropic');
    const lista = buscaComModelos(...sugeridos, 'claude-outro');
    const primeira = await conectarComChave({ tipo: 'anthropic', chave: 'sk-ant-antiga' }, { buscar: lista });

    // O dono desliga tudo, menos um modelo que ele escolheu como padrão.
    const banco = lerBanco();
    const registro = banco.provedores.find(p => p.id === primeira.provedor.id);
    for (const m of registro?.modelos ?? []) {
      m.liberado = m.id === 'claude-outro';
      m.padrao = m.id === 'claude-outro';
    }
    salvarBanco(banco);

    const segunda = await conectarComChave({ tipo: 'anthropic', chave: 'sk-ant-nova' }, { buscar: lista });

    expect(liberados(segunda.provedor.modelos)).toEqual(['claude-outro']);
    expect(padroes(segunda.provedor.modelos)).toEqual(['claude-outro']);
  });
});
