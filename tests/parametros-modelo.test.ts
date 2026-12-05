import { describe, expect, it } from 'vitest';
import { MODELOS_SUGERIDOS } from '../server/conectar';
import { limiteSaidaPara, montarPedidoGeracao, tetoIncluiRaciocinio } from '../server/providers';
import type { ProvedorInterno } from '../server/store';
import type { ModeloAdministrativo, ProtocoloModelo, TipoProvedor } from '../src/types';

// Regras conferidas na doc oficial em 2026-12-05; as URLs e as frases estão nos comentários de server/providers.ts.

function modelo(id: string, protocolo: ProtocoloModelo): ModeloAdministrativo {
  return { id, nome: id, protocolo, liberado: false, disponivel: true, manual: false, padrao: false };
}

function provedorDe(tipo: TipoProvedor): ProvedorInterno {
  return {
    id: `p-${tipo}`, nome: tipo, tipo, baseUrl: 'https://exemplo.test/v1', ativo: true, autenticacao: 'bearer',
    caminhoModelos: '/models', caminhoGeracao: '/chat/completions', tempoLimiteMs: 30_000, modelos: [], chave: 'k'
  };
}

function corpoDe(tipo: TipoProvedor, id: string, protocolo: ProtocoloModelo, tentativa = 1): Record<string, unknown> {
  return montarPedidoGeracao(provedorDe(tipo), modelo(id, protocolo), 'sistema', 'usuario', tentativa).corpo;
}

describe('parâmetros por família de modelo', () => {
  describe('Anthropic direto: temperature', () => {
    // Doc "Sampling parameters": estes modelos dão 400 a temperature fora do padrão em todo pedido.
    it.each([
      'claude-fable-5-2', 'claude-fable-5-1', 'claude-fable-5',
      'claude-mythos-5-2', 'claude-mythos-5-1', 'claude-mythos-5', 'claude-mythos-preview',
      'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7',
      'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-haiku-5-5'
    ])('%s vai sem temperature', id => {
      const corpo = corpoDe('anthropic', id, 'anthropic');
      expect('temperature' in corpo).toBe(false);
      expect(corpo.model).toBe(id);
    });

    it.each(['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5-20251001'])('%s continua com temperature', id => {
      expect(corpoDe('anthropic', id, 'anthropic', 1).temperature).toBe(0.05);
      expect(corpoDe('anthropic', id, 'anthropic', 2).temperature).toBe(0);
    });

    it('a regra é só do tipo anthropic: MiniMax no formato Anthropic continua com temperature', () => {
      expect(corpoDe('minimax-anthropic', 'claude-opus-5-5', 'anthropic').temperature).toBe(0.05);
    });
  });

  describe('Anthropic direto: raciocínio e teto de saída', () => {
    it.each(['claude-opus-5', 'claude-sonnet-5', 'claude-haiku-5-5'])('%s desliga o raciocínio e mantém o teto 1024', id => {
      const corpo = corpoDe('anthropic', id, 'anthropic');
      expect(corpo.thinking).toEqual({ type: 'disabled' });
      expect('output_config' in corpo).toBe(false);
      expect(corpo.max_tokens).toBe(1024);
    });

    it('claude-sonnet-5-5 pede between_tools (não aceita disabled) e mantém o teto 1024', () => {
      const corpo = corpoDe('anthropic', 'claude-sonnet-5-5', 'anthropic');
      expect(corpo.thinking).toEqual({ type: 'between_tools' });
      expect(corpo.max_tokens).toBe(1024);
    });

    it.each(['claude-opus-5-5', 'claude-fable-5-2', 'claude-mythos-5-1'])('%s (raciocínio sempre ligado) pede esforço baixo', id => {
      const corpo = corpoDe('anthropic', id, 'anthropic');
      expect(corpo.output_config).toEqual({ effort: 'low' });
      expect('thinking' in corpo).toBe(false);
      expect(corpo.max_tokens).toBe(1024);
    });

    // Id com data, no formato de `claude-haiku-4-5-20251001` (8 dígitos). A data é só de teste: o snapshot datado segue a regra
    // do id sem data, para temperature e para raciocínio.
    describe('id com data (snapshot) segue a mesma regra do id sem data', () => {
      it.each([
        ['claude-opus-5-20990101', { thinking: { type: 'disabled' } }],
        ['claude-sonnet-5-20990101', { thinking: { type: 'disabled' } }],
        ['claude-haiku-5-5-20990101', { thinking: { type: 'disabled' } }],
        ['claude-sonnet-5-5-20990101', { thinking: { type: 'between_tools' } }],
        ['claude-opus-5-5-20990101', { output_config: { effort: 'low' } }]
      ])('%s', (id, esperado) => {
        const corpo = corpoDe('anthropic', id, 'anthropic');
        expect('temperature' in corpo).toBe(false);
        expect({ thinking: corpo.thinking, output_config: corpo.output_config }).toEqual({ thinking: undefined, output_config: undefined, ...esperado });
        expect(corpo.max_tokens).toBe(1024);
      });
    });

    // Um id que a doc ainda não cobre não ganha campo de raciocínio por semelhança de nome.
    it.each(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-1', 'claude-sonnet-5-5-preview'])('%s (fora da tabela da doc) não leva thinking nem esforço', id => {
      const corpo = corpoDe('anthropic', id, 'anthropic');
      expect('thinking' in corpo).toBe(false);
      expect('output_config' in corpo).toBe(false);
    });

    it.each(['claude-opus-4-8', 'claude-opus-4-7', 'claude-sonnet-4-6', 'claude-haiku-4-5-20251001'])('%s (raciocínio desligado sem o campo) não leva thinking nem esforço', id => {
      const corpo = corpoDe('anthropic', id, 'anthropic');
      expect('thinking' in corpo).toBe(false);
      expect('output_config' in corpo).toBe(false);
      expect(corpo.max_tokens).toBe(1024);
    });
  });

  describe('OpenAI direto: família GPT-6', () => {
    it.each(['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6-sol'])('%s aceita esforço none: raciocínio desligado, temperature e teto 1024 ficam', id => {
      const corpo = corpoDe('openai', id, 'openai-chat', 2);
      expect(corpo.reasoning_effort).toBe('none');
      expect(corpo.temperature).toBe(0);
      expect(corpo.max_completion_tokens).toBe(1024);
    });

    it.each(['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-astra'])('%s não aceita none: esforço low, sem temperature e teto 25000', id => {
      const corpo = corpoDe('openai', id, 'openai-chat');
      expect(corpo.reasoning_effort).toBe('low');
      expect('temperature' in corpo).toBe(false);
      expect(corpo.max_completion_tokens).toBe(25_000);
      expect('max_tokens' in corpo).toBe(false);
    });

    it('modelo fora da família GPT-6 segue como antes', () => {
      const corpo = corpoDe('openai', 'gpt-4.1-mini', 'openai-chat');
      expect(corpo.temperature).toBe(0.05);
      expect('reasoning_effort' in corpo).toBe(false);
      expect(corpo.max_completion_tokens).toBe(1024);
    });
  });

  describe('OpenRouter: parâmetro não suportado é ignorado pelo provedor, nada muda', () => {
    it.each(['openai/gpt-6.2-sol', 'anthropic/claude-sonnet-5.5'])('%s leva temperature e o teto 1024', id => {
      const corpo = corpoDe('openrouter', id, 'openai-chat');
      expect(corpo.temperature).toBe(0.05);
      expect(corpo.max_tokens).toBe(1024);
      expect('reasoning_effort' in corpo).toBe(false);
    });
  });

  describe('limiteSaidaPara é o teto que vai no corpo', () => {
    function tetoDoCorpo(corpo: Record<string, unknown>): unknown {
      return corpo.max_tokens ?? corpo.max_completion_tokens;
    }

    it.each<[TipoProvedor, string, ProtocoloModelo, number]>([
      ['openai', 'gpt-6-luna', 'openai-chat', 1024],
      ['openai', 'gpt-6.1-terra', 'openai-chat', 1024],
      ['openai', 'gpt-6.2-sol', 'openai-chat', 25_000],
      ['openai', 'gpt-6.2-astra', 'openai-chat', 25_000],
      ['anthropic', 'claude-haiku-5-5', 'anthropic', 1024],
      ['anthropic', 'claude-sonnet-5-5', 'anthropic', 1024],
      ['anthropic', 'claude-opus-5', 'anthropic', 1024],
      ['anthropic', 'claude-opus-5-5', 'anthropic', 1024]
    ])('%s %s: teto $3', (tipo, id, protocolo, teto) => {
      const provedor = provedorDe(tipo);
      const m = modelo(id, protocolo);
      expect(limiteSaidaPara(provedor, m)).toBe(teto);
      expect(tetoDoCorpo(montarPedidoGeracao(provedor, m, 's', 'u', 1).corpo)).toBe(teto);
    });
  });

  describe('tetoIncluiRaciocinio: teto elevado porque o raciocínio conta nele (Ruling R13)', () => {
    it.each<[TipoProvedor, string, ProtocoloModelo, boolean]>([
      ['openai', 'gpt-6.2-astra', 'openai-chat', true],
      ['openai', 'gpt-6.2-sol', 'openai-chat', true],
      ['openai', 'gpt-6-luna', 'openai-chat', false],
      ['openai', 'gpt-6.1-terra', 'openai-chat', false],
      ['anthropic', 'claude-opus-5-5', 'anthropic', false],
      ['anthropic', 'claude-haiku-5-5', 'anthropic', false],
      ['stepfun', 'step-3.7-flash', 'openai-chat', false],
      ['openrouter', 'openai/gpt-6.2-sol', 'openai-chat', false]
    ])('%s %s: $3', (tipo, id, protocolo, esperado) => {
      expect(tetoIncluiRaciocinio(provedorDe(tipo), modelo(id, protocolo))).toBe(esperado);
    });

    it('o padrão da OpenAI (primeiro sugerido) não é marcado', () => {
      const padrao = MODELOS_SUGERIDOS.openai?.[0];
      expect(padrao).toBe('gpt-6-luna');
      expect(tetoIncluiRaciocinio(provedorDe('openai'), modelo(padrao ?? '', 'openai-chat'))).toBe(false);
    });
  });
});
