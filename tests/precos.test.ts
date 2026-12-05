import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { conectarComChave } from '../server/conectar';
import { app } from '../server/index';
import {
  atualizarPrecos, estimarCustos, estimarSerie, precoDoModelo, promptDeReferencia, somarFaixas, textoCustoSerie, tokensDeEntrada
} from '../server/precos';
import { limiteSaidaPara, montarPedidoGeracao } from '../server/providers';
import { fetchProtegido } from '../server/security';
import { configurarPastaDados, lerBanco, salvarBanco, type ProvedorInterno } from '../server/store';
import type { ModeloAdministrativo, ProtocoloModelo, TipoProvedor } from '../src/types';
import modelsDevRecorte from './fixtures/modelsdev-recorte.json';
import openRouterRecorte from './fixtures/openrouter-recorte.json';

// A rota chama atualizarPrecos; a camada de cima troca só o que o teste pede e deixa o resto passar para a função de verdade.
vi.mock('../server/precos', async importOriginal => {
  const real = await importOriginal<typeof import('../server/precos')>();
  return { ...real, atualizarPrecos: vi.fn(real.atualizarPrecos) };
});

const URL_MODELS_DEV = 'https://models.dev/api.json';
const URL_OPENROUTER = 'https://openrouter.ai/api/v1/models';
const HORA_MS = 3_600_000;
const DEZ_MINUTOS_MS = 10 * 60_000;
const T0 = Date.UTC(2026, 11, 5, 12, 0, 0);
const SEM_REDE = new Error('Não foi possível acessar o provedor.');

type OpcoesBusca = Parameters<typeof fetchProtegido>[1];
interface Chamada { endereco: string; opcoes: OpcoesBusca }

/** `fetchProtegido` falso: devolve os recortes de catálogo (ou o erro dado) e anota cada chamada. */
function rede(modelsdev: unknown = modelsDevRecorte, openrouter: unknown = openRouterRecorte): { fetch: typeof fetchProtegido; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  const fetch = (async (endereco: string, opcoes: OpcoesBusca) => {
    chamadas.push({ endereco, opcoes });
    const dados = endereco === URL_MODELS_DEV ? modelsdev : endereco === URL_OPENROUTER ? openrouter : new Error(`endereço inesperado: ${endereco}`);
    if (dados instanceof Error) throw dados;
    return { status: 200, dados };
  }) as typeof fetchProtegido;
  return { fetch, chamadas };
}

/** Catálogo no formato do models.dev: `{ <provedor>: { id, name, models: { <modelo>: {...} } } }`. */
function catalogoModelsDev(provedores: Record<string, Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(provedores).map(([chave, models]) => [chave, { id: chave, name: chave, models }]));
}

function entradaOpenRouter(id: string, prompt: string, completion: string, contexto = 100_000): Record<string, unknown> {
  return { id, name: id, context_length: contexto, pricing: { prompt, completion } };
}

function modelo(id: string, extra: Partial<ModeloAdministrativo> = {}): ModeloAdministrativo {
  return { id, nome: id, protocolo: 'openai-chat', liberado: false, disponivel: true, manual: false, padrao: false, ...extra };
}

function provedorDe(tipo: TipoProvedor, extra: Partial<ProvedorInterno> = {}): ProvedorInterno {
  return {
    id: `p-${tipo}`, nome: tipo, tipo, baseUrl: 'https://exemplo.test/v1', ativo: true, autenticacao: 'bearer',
    caminhoModelos: '/models', caminhoGeracao: '/chat/completions', tempoLimiteMs: 30_000, modelos: [], ...extra
  };
}

describe('preços e estimativas', () => {
  let pasta: string;
  let consoleErro: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    pasta = mkdtempSync(join(tmpdir(), 'precos-chess-'));
    configurarPastaDados(pasta);
    // As falhas de rede são o assunto de vários testes; o aviso vai para o log do servidor e não deve poluir a saída.
    consoleErro = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleErro.mockRestore();
    configurarPastaDados(null);
    rmSync(pasta, { recursive: true, force: true });
  });

  describe('catálogos', () => {
    it('OpenRouter: pricing.prompt "0.000008" vira 8 USD por milhão', async () => {
      await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });

      expect(precoDoModelo('openrouter', 'openai/gpt-6.2-astra')).toEqual({ entradaUsdPorMilhao: 8, saidaUsdPorMilhao: 40, contexto: 1_050_000 });
      // Sem resto de ponto flutuante: 0.0000000503 × 1e6 não pode virar 0.05030000000000001.
      expect(precoDoModelo('openrouter', 'deepseek/deepseek-v4.1-flash')).toEqual({ entradaUsdPorMilhao: 0.0503, saidaUsdPorMilhao: 0.48, contexto: 1_048_576 });
    });

    it('models.dev: cost.input 1 / output 5 viram 1 e 5 por milhão', async () => {
      await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });

      expect(precoDoModelo('anthropic', 'claude-haiku-4-5-20251001')).toEqual({ entradaUsdPorMilhao: 1, saidaUsdPorMilhao: 5, contexto: 200_000 });
      // O preço é o do próprio modelo, não o de experimental.modes.fast.cost (16/80 no mesmo registro).
      expect(precoDoModelo('openai', 'gpt-6.2-astra')).toEqual({ entradaUsdPorMilhao: 8, saidaUsdPorMilhao: 40, contexto: 1_050_000 });
      expect(precoDoModelo('minimax-openai', 'MiniMax-M3')).toEqual({ entradaUsdPorMilhao: 0.3, saidaUsdPorMilhao: 1.2, contexto: 1_000_000 });
    });

    it('unidades coerentes entre as duas fontes: o mesmo modelo custa o mesmo nas duas', async () => {
      await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });

      const direto = precoDoModelo('openai', 'gpt-6.2-astra');
      const pelaOpenRouter = precoDoModelo('openrouter', 'openai/gpt-6.2-astra');
      expect(direto).not.toBeNull();
      expect(pelaOpenRouter).toEqual(direto);
    });

    it('baixa os dois catálogos com fetchProtegido, só endereços fixos, tipo personalizado e tetos de 16 MiB e 4 MiB', async () => {
      const r = rede();
      await atualizarPrecos({ fetch: r.fetch, agora: () => T0 });

      expect(r.chamadas.map(c => c.endereco).sort()).toEqual([URL_MODELS_DEV, URL_OPENROUTER].sort());
      expect(r.chamadas.find(c => c.endereco === URL_MODELS_DEV)?.opcoes).toMatchObject({ tipo: 'personalizado', maximoBytes: 16 * 1024 * 1024 });
      expect(r.chamadas.find(c => c.endereco === URL_OPENROUTER)?.opcoes).toMatchObject({ tipo: 'personalizado', maximoBytes: 4 * 1024 * 1024 });
    });

    it('grava só o recorte em <pasta de dados>/precos.json', async () => {
      await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });

      const arquivo = join(pasta, 'precos.json');
      expect(existsSync(arquivo)).toBe(true);
      const texto = readFileSync(arquivo, 'utf8');
      // Só preço e janela: nada do resto do registro (descrição, modalidades) e nada de modelo sem preço válido.
      expect(texto).not.toContain('description');
      expect(texto).not.toContain('crouton-alpha-free');
      expect(texto).not.toContain('openrouter/auto');
      expect(JSON.parse(texto).versao).toBe(1);
    });
  });

  describe('ligação tipo → catálogo', () => {
    it('cada tipo lê a chave certa do models.dev (stepfun é o Step Plan global, não o da China)', async () => {
      // Um modelo "m" por chave, com preço próprio; as chaves iscas (stepfun, stepfun-step-plan, minimax-cn) não podem ser lidas.
      const chaves = ['openai', 'anthropic', 'google', 'minimax', 'stepfun-ai-step-plan', 'opencode', 'opencode-go', 'stepfun', 'stepfun-step-plan', 'minimax-cn'];
      const catalogo = catalogoModelsDev(Object.fromEntries(chaves.map((chave, i) => [chave, { m: { cost: { input: i + 1, output: (i + 1) * 10 } } }])));
      await atualizarPrecos({ fetch: rede(catalogo).fetch, agora: () => T0 });

      const saidaDe = (tipo: TipoProvedor): number | undefined => precoDoModelo(tipo, 'm')?.saidaUsdPorMilhao;
      const esperada = (chave: string): number => (chaves.indexOf(chave) + 1) * 10;
      expect(saidaDe('openai')).toBe(esperada('openai'));
      expect(saidaDe('anthropic')).toBe(esperada('anthropic'));
      expect(saidaDe('google')).toBe(esperada('google'));
      expect(saidaDe('minimax-openai')).toBe(esperada('minimax'));
      expect(saidaDe('minimax-anthropic')).toBe(esperada('minimax'));
      expect(saidaDe('stepfun')).toBe(esperada('stepfun-ai-step-plan'));
      expect(saidaDe('opencode-zen')).toBe(esperada('opencode'));
      expect(saidaDe('opencode-go')).toBe(esperada('opencode-go'));
    });

    it('openrouter lê o catálogo da OpenRouter e os outros tipos não enxergam esse catálogo', async () => {
      await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });

      expect(precoDoModelo('openrouter', 'openai/gpt-6.2-astra')).not.toBeNull();
      expect(precoDoModelo('openai', 'openai/gpt-6.2-astra')).toBeNull();
      expect(precoDoModelo('openrouter', 'gpt-6.2-astra')).toBeNull();
    });

    it('google acha o preço com ou sem o prefixo "models/"', async () => {
      const catalogo = catalogoModelsDev({ google: { 'gemini-x': { cost: { input: 0.75, output: 3.75 } } } });
      await atualizarPrecos({ fetch: rede(catalogo).fetch, agora: () => T0 });

      expect(precoDoModelo('google', 'gemini-x')?.saidaUsdPorMilhao).toBe(3.75);
      expect(precoDoModelo('google', 'models/gemini-x')?.saidaUsdPorMilhao).toBe(3.75);
    });

    it('precoDoModelo de tipo sem mapa (llamacpp) é null, mesmo com o catálogo cheio', async () => {
      await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });

      expect(precoDoModelo('llamacpp', 'gpt-6.2-astra')).toBeNull();
      expect(precoDoModelo('personalizado', 'gpt-6.2-astra')).toBeNull();
    });

    it('id que só existe como propriedade herdada de Object não vira preço', async () => {
      await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });

      expect(precoDoModelo('openai', 'constructor')).toBeNull();
      expect(precoDoModelo('openrouter', '__proto__')).toBeNull();
    });
  });

  describe('o que conta como preço conhecido', () => {
    it('sem preço de saída (ausente, zero ou negativo) ou com entrada negativa ou ausente: null', async () => {
      const catalogo = catalogoModelsDev({
        openai: {
          valido: { cost: { input: 1, output: 5 } },
          'entrada-zero': { cost: { input: 0, output: 2 } },
          'sem-saida': { cost: { input: 1 } },
          'saida-zero': { cost: { input: 1, output: 0 } },
          'saida-negativa': { cost: { input: 1, output: -1 } },
          'entrada-negativa': { cost: { input: -1, output: 5 } },
          'sem-entrada': { cost: { output: 5 } },
          'sem-custo': {},
          'custo-em-texto': { cost: { input: '1', output: '5' } }
        }
      });
      await atualizarPrecos({ fetch: rede(catalogo).fetch, agora: () => T0 });

      expect(precoDoModelo('openai', 'valido')).toEqual({ entradaUsdPorMilhao: 1, saidaUsdPorMilhao: 5 });
      // Entrada de graça com saída paga existe (é o caso de alguns modelos) e continua sendo um preço.
      expect(precoDoModelo('openai', 'entrada-zero')).toEqual({ entradaUsdPorMilhao: 0, saidaUsdPorMilhao: 2 });
      for (const id of ['sem-saida', 'saida-zero', 'saida-negativa', 'entrada-negativa', 'sem-entrada', 'sem-custo', 'custo-em-texto']) {
        expect(precoDoModelo('openai', id), id).toBeNull();
      }
    });

    it('registros reais: roteador da OpenRouter (-1), gratuitos (0 e 0), saída zero e Step Plan sem custo são null', async () => {
      await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });

      expect(precoDoModelo('openrouter', 'openrouter/auto')).toBeNull();
      expect(precoDoModelo('openrouter', 'recursive/flint-v1.1:free')).toBeNull();
      expect(precoDoModelo('openrouter', 'scaledown/summarize')).toBeNull();
      expect(precoDoModelo('opencode-zen', 'crouton-alpha-free')).toBeNull();
      expect(precoDoModelo('stepfun', 'step-3.7-flash')).toBeNull();
    });

    it('OpenRouter: preço ilegível (texto, vazio) é null', async () => {
      const lista = { data: [entradaOpenRouter('x/ok', '0.000001', '0.000002'), entradaOpenRouter('x/texto', 'caro', 'barato'), entradaOpenRouter('x/vazio', '', '')] };
      await atualizarPrecos({ fetch: rede(undefined, lista).fetch, agora: () => T0 });

      expect(precoDoModelo('openrouter', 'x/ok')).toEqual({ entradaUsdPorMilhao: 1, saidaUsdPorMilhao: 2, contexto: 100_000 });
      expect(precoDoModelo('openrouter', 'x/texto')).toBeNull();
      expect(precoDoModelo('openrouter', 'x/vazio')).toBeNull();
    });
  });

  describe('validade, falha de rede e cache', () => {
    it('sem rede e sem cache → precoDoModelo devolve null e atualizarPrecos não lança', async () => {
      await expect(atualizarPrecos({ fetch: rede(SEM_REDE, SEM_REDE).fetch, agora: () => T0 })).resolves.toBeUndefined();

      expect(precoDoModelo('openai', 'gpt-6.2-astra')).toBeNull();
      expect(precoDoModelo('openrouter', 'openai/gpt-6.2-astra')).toBeNull();
      // Nada para guardar: não deixa arquivo vazio que pareça cache.
      expect(existsSync(join(pasta, 'precos.json'))).toBe(false);
    });

    it('sem rede com cache antigo → usa o cache', async () => {
      await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });
      const antes = readFileSync(join(pasta, 'precos.json'), 'utf8');

      const r = rede(SEM_REDE, SEM_REDE);
      await expect(atualizarPrecos({ fetch: r.fetch, agora: () => T0 + 25 * HORA_MS })).resolves.toBeUndefined();

      expect(r.chamadas).toHaveLength(2); // o cache venceu, então tentou
      expect(precoDoModelo('anthropic', 'claude-haiku-4-5-20251001')?.saidaUsdPorMilhao).toBe(5);
      expect(precoDoModelo('openrouter', 'openai/gpt-6.2-astra')?.saidaUsdPorMilhao).toBe(40);
      // A falha não reescreve o arquivo: a data antiga fica e a próxima chamada tenta de novo.
      expect(readFileSync(join(pasta, 'precos.json'), 'utf8')).toBe(antes);
    });

    it('cache com menos de 24 h não chama a rede; com 24 h chama', async () => {
      const primeira = rede();
      await atualizarPrecos({ fetch: primeira.fetch, agora: () => T0 });
      expect(primeira.chamadas).toHaveLength(2);

      const dentro = rede();
      await atualizarPrecos({ fetch: dentro.fetch, agora: () => T0 + 24 * HORA_MS - 1 });
      expect(dentro.chamadas).toHaveLength(0);

      const fora = rede();
      await atualizarPrecos({ fetch: fora.fetch, agora: () => T0 + 24 * HORA_MS });
      expect(fora.chamadas).toHaveLength(2);
    });

    it('relógio que andou para trás não deixa o cache "fresco" para sempre', async () => {
      await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });

      const r = rede();
      await atualizarPrecos({ fetch: r.fetch, agora: () => T0 - HORA_MS });
      expect(r.chamadas).toHaveLength(2);
    });

    it('cada catálogo vence sozinho: o que falhou é tentado de novo sem baixar o outro', async () => {
      await atualizarPrecos({ fetch: rede(undefined, SEM_REDE).fetch, agora: () => T0 });
      expect(precoDoModelo('openai', 'gpt-6.2-astra')).not.toBeNull();
      expect(precoDoModelo('openrouter', 'openai/gpt-6.2-astra')).toBeNull();

      const r = rede();
      await atualizarPrecos({ fetch: r.fetch, agora: () => T0 + HORA_MS });

      expect(r.chamadas.map(c => c.endereco)).toEqual([URL_OPENROUTER]);
      expect(precoDoModelo('openrouter', 'openai/gpt-6.2-astra')).not.toBeNull();
      expect(precoDoModelo('openai', 'gpt-6.2-astra')).not.toBeNull();
    });

    it.each([
      ['resposta que não é catálogo (HTML)', { status: 200, dados: { texto: '<html>fora do ar</html>' } }],
      ['catálogo sem nenhum preço', { status: 200, dados: {} }],
      ['código 500', { status: 500, dados: { erro: 'falhou' } }]
    ])('%s não apaga o cache bom', async (_nome, resposta) => {
      await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });
      const antes = readFileSync(join(pasta, 'precos.json'), 'utf8');

      const ruim = (async () => resposta) as unknown as typeof fetchProtegido;
      await expect(atualizarPrecos({ fetch: ruim, agora: () => T0 + 25 * HORA_MS })).resolves.toBeUndefined();

      expect(readFileSync(join(pasta, 'precos.json'), 'utf8')).toBe(antes);
      expect(precoDoModelo('openai', 'gpt-6.2-astra')?.saidaUsdPorMilhao).toBe(40);
    });

    it('arquivo de cache corrompido vale como sem cache e é refeito na próxima atualização', async () => {
      writeFileSync(join(pasta, 'precos.json'), '{"versao":1,"modelsdev":{"atualizadoEm":', 'utf8');
      expect(precoDoModelo('openai', 'gpt-6.2-astra')).toBeNull();

      await expect(atualizarPrecos({ fetch: rede().fetch, agora: () => T0 })).resolves.toBeUndefined();

      expect(precoDoModelo('openai', 'gpt-6.2-astra')?.saidaUsdPorMilhao).toBe(40);
    });

    describe('espera depois de uma falha (a rota é pública e chama a atualização a cada visita)', () => {
      it('falhou, e uma segunda chamada em menos de 10 minutos não chama a rede nem repete o aviso no log', async () => {
        await atualizarPrecos({ fetch: rede(SEM_REDE, SEM_REDE).fetch, agora: () => T0 });
        const avisos = consoleErro.mock.calls.length;
        expect(avisos).toBeGreaterThan(0);

        const r = rede(); // a rede voltou, mas ainda é cedo para tentar de novo
        await atualizarPrecos({ fetch: r.fetch, agora: () => T0 + DEZ_MINUTOS_MS - 1 });

        expect(r.chamadas).toHaveLength(0);
        expect(consoleErro.mock.calls).toHaveLength(avisos);
        expect(precoDoModelo('openai', 'gpt-6.2-astra')).toBeNull();
      });

      it('passados 10 minutos chama a rede de novo, e dando certo a espera acaba', async () => {
        await atualizarPrecos({ fetch: rede(SEM_REDE, SEM_REDE).fetch, agora: () => T0 });

        const r = rede();
        await atualizarPrecos({ fetch: r.fetch, agora: () => T0 + DEZ_MINUTOS_MS });

        expect(r.chamadas).toHaveLength(2);
        expect(precoDoModelo('openai', 'gpt-6.2-astra')?.saidaUsdPorMilhao).toBe(40);
        expect(precoDoModelo('openrouter', 'openai/gpt-6.2-astra')?.saidaUsdPorMilhao).toBe(40);
      });

      it.each([
        ['rede fora do ar', SEM_REDE],
        ['código 500', { status: 500, dados: { erro: 'falhou' } }],
        ['200 com corpo que não é catálogo', { status: 200, dados: { texto: '<html>fora do ar</html>' } }]
      ])('%s também conta como falha', async (_nome, falha) => {
        const ruim = (async () => { if (falha instanceof Error) throw falha; return falha; }) as unknown as typeof fetchProtegido;
        await atualizarPrecos({ fetch: ruim, agora: () => T0 });

        const r = rede();
        await atualizarPrecos({ fetch: r.fetch, agora: () => T0 + 60_000 });

        expect(r.chamadas).toHaveLength(0);
      });

      it('a espera é de cada catálogo: um que deu certo não libera o que falhou', async () => {
        // T0: os dois falham. T0 + 11 min: o models.dev volta e a OpenRouter falha de novo (nova espera a partir daqui).
        await atualizarPrecos({ fetch: rede(SEM_REDE, SEM_REDE).fetch, agora: () => T0 });
        const meio = T0 + 11 * 60_000;
        await atualizarPrecos({ fetch: rede(undefined, SEM_REDE).fetch, agora: () => meio });

        // 1 min depois: o models.dev está fresco e a OpenRouter ainda espera.
        const cedo = rede();
        await atualizarPrecos({ fetch: cedo.fetch, agora: () => meio + 60_000 });
        expect(cedo.chamadas).toHaveLength(0);

        // 10 min depois da 2ª falha: só a OpenRouter é tentada.
        const tarde = rede();
        await atualizarPrecos({ fetch: tarde.fetch, agora: () => meio + DEZ_MINUTOS_MS });
        expect(tarde.chamadas.map(c => c.endereco)).toEqual([URL_OPENROUTER]);
      });

      it('trocar a pasta de dados zera a espera', async () => {
        await atualizarPrecos({ fetch: rede(SEM_REDE, SEM_REDE).fetch, agora: () => T0 });
        const outraPasta = mkdtempSync(join(tmpdir(), 'precos-chess-outra-'));
        try {
          configurarPastaDados(outraPasta);

          const r = rede();
          await atualizarPrecos({ fetch: r.fetch, agora: () => T0 + 60_000 });

          expect(r.chamadas).toHaveLength(2);
        } finally {
          configurarPastaDados(pasta);
          rmSync(outraPasta, { recursive: true, force: true });
        }
      });

      it('relógio que andou para trás não prende a espera', async () => {
        await atualizarPrecos({ fetch: rede(SEM_REDE, SEM_REDE).fetch, agora: () => T0 });

        const r = rede();
        await atualizarPrecos({ fetch: r.fetch, agora: () => T0 - HORA_MS });

        expect(r.chamadas).toHaveLength(2);
      });
    });

    describe('pasta de dados que não aceita gravação', () => {
      /** A "pasta de dados" é um arquivo comum: `mkdir` falha, então precos.json nunca chega ao disco. */
      function pastaQueNaoGrava(): string {
        const arquivo = join(pasta, 'isto-e-um-arquivo');
        writeFileSync(arquivo, 'x', 'utf8');
        configurarPastaDados(arquivo);
        return arquivo;
      }

      it('o preço baixado continua valendo em memória e a próxima chamada em 24 h não baixa de novo', async () => {
        pastaQueNaoGrava();
        await expect(atualizarPrecos({ fetch: rede().fetch, agora: () => T0 })).resolves.toBeUndefined();

        expect(precoDoModelo('openai', 'gpt-6.2-astra')?.saidaUsdPorMilhao).toBe(40);
        expect(precoDoModelo('openrouter', 'openai/gpt-6.2-astra')?.saidaUsdPorMilhao).toBe(40);
        expect(consoleErro).toHaveBeenCalledWith(expect.stringContaining('[precos]'));

        const dentro = rede();
        await atualizarPrecos({ fetch: dentro.fetch, agora: () => T0 + 24 * HORA_MS - 1 });
        expect(dentro.chamadas).toHaveLength(0);
        expect(precoDoModelo('openai', 'gpt-6.2-astra')?.saidaUsdPorMilhao).toBe(40);

        // Vencida a validade de 24 h, volta a baixar como qualquer outro cache.
        const fora = rede();
        await atualizarPrecos({ fetch: fora.fetch, agora: () => T0 + 24 * HORA_MS });
        expect(fora.chamadas).toHaveLength(2);
      });

      it('sem disco e sem rede, o que já estava em memória não se perde', async () => {
        pastaQueNaoGrava();
        await atualizarPrecos({ fetch: rede().fetch, agora: () => T0 });

        await atualizarPrecos({ fetch: rede(SEM_REDE, SEM_REDE).fetch, agora: () => T0 + 25 * HORA_MS });

        expect(precoDoModelo('anthropic', 'claude-haiku-4-5-20251001')?.saidaUsdPorMilhao).toBe(5);
      });
    });

    it('duas chamadas ao mesmo tempo fazem uma só ida à rede', async () => {
      const r = rede();
      await Promise.all([atualizarPrecos({ fetch: r.fetch, agora: () => T0 }), atualizarPrecos({ fetch: r.fetch, agora: () => T0 })]);

      expect(r.chamadas).toHaveLength(2); // um download de cada catálogo, não quatro
    });
  });

  describe('limiteSaidaPara (o teto de saída que montarPedidoGeracao já usava)', () => {
    function tetoDoCorpo(corpo: Record<string, unknown>): unknown {
      const config = corpo.generationConfig as { maxOutputTokens?: number } | undefined;
      return corpo.max_tokens ?? corpo.max_completion_tokens ?? corpo.max_output_tokens ?? config?.maxOutputTokens;
    }

    it.each<[TipoProvedor, string, ProtocoloModelo, number, boolean]>([
      ['stepfun', 'step-3.7-flash', 'openai-chat', 4096, true],
      ['stepfun', 'step-3.5-flash-2603', 'openai-chat', 4096, true],
      ['stepfun', 'step-3.5-flash', 'openai-chat', 2048, false],
      ['stepfun', 'step-5', 'openai-chat', 2048, false],
      // 25000 desde a Tarefa 9: a doc de raciocínio da OpenAI manda reservar pelo menos 25.000 tokens (ver providers.ts).
      ['openai', 'gpt-6.2-sol', 'openai-chat', 25_000, false],
      ['anthropic', 'claude-sonnet-4-6', 'anthropic', 1024, false],
      ['opencode-zen', 'gemini-x', 'google', 1024, false],
      ['opencode-zen', 'gpt-x', 'openai-responses', 1024, false]
    ])('%s %s (%s): teto %i, igual ao do pedido montado', (tipo, id, protocolo, teto, raciocinioAlto) => {
      const provedor = provedorDe(tipo, { chave: 'k' });
      const m = modelo(id, { protocolo });

      expect(limiteSaidaPara(provedor, m)).toBe(teto);
      const corpo = montarPedidoGeracao(provedor, m, 'sistema', 'usuario', 1).corpo;
      expect(tetoDoCorpo(corpo)).toBe(teto);
      expect(corpo.reasoning_effort === 'high').toBe(raciocinioAlto);
    });
  });

  describe('estimativas', () => {
    const preco = { entradaUsdPorMilhao: 2, saidaUsdPorMilhao: 10 };

    it('tokens de entrada: promptBase com PGN vazio e com PGN de 6000 caracteres, ÷ 4 arredondado para cima', () => {
      const chars = (p: { sistema: string; usuario: string }): number => p.sistema.length + p.usuario.length;
      const vazio = promptDeReferencia('');
      const cheio = promptDeReferencia('x'.repeat(6000));

      expect(tokensDeEntrada()).toEqual({ tipico: Math.ceil(chars(vazio) / 4), maximo: Math.ceil(chars(cheio) / 4) });
      expect(vazio.usuario).toContain('PGN recente: (primeiro lance)');
      expect(cheio.usuario).toContain(`PGN recente: ${'x'.repeat(6000)}\n`);
      // Só o PGN muda: 6000 − 16 ("(primeiro lance)") = 5984 caracteres = 1496 tokens.
      expect(tokensDeEntrada().maximo - tokensDeEntrada().tipico).toBe(1496);
      expect(tokensDeEntrada().tipico).toBeGreaterThan(200);
    });

    it.each<[TipoProvedor, string, number]>([
      ['openai', 'gpt-6.2-sol', 25_000],
      ['stepfun', 'step-3.7-flash', 4096]
    ])('%s %s: partida e caso do Benchessmark seguem as fórmulas, com saída de %i tokens', (tipo, id, saida) => {
      const provedor = provedorDe(tipo);
      const m = modelo(id);
      const { tipico: tt, maximo: tm } = tokensDeEntrada();

      const e = estimarCustos(provedor, m, preco);

      expect(limiteSaidaPara(provedor, m)).toBe(saida);
      const chamada = (tokens: number): number => (tokens * preco.entradaUsdPorMilhao + saida * preco.saidaUsdPorMilhao) / 1e6;
      expect(e.partida.tipico).toBeCloseTo(40 * chamada(tt), 12);
      expect(e.partida.pior).toBeCloseTo(40 * 3 * chamada(tm), 12);
      // Benchessmark: entrada sem PGN, 1 chamada no típico e 3 no pior caso.
      expect(e.casoBenchessmark.tipico).toBeCloseTo(chamada(tt), 12);
      expect(e.casoBenchessmark.pior).toBeCloseTo(3 * chamada(tt), 12);
      expect(e.partida.pior).toBeGreaterThan(e.partida.tipico);
      expect(e.casoBenchessmark.pior).toBeGreaterThan(e.casoBenchessmark.tipico);
    });

    it('gpt-6.2-astra (teto elevado pelo raciocínio): marca soTeto e o pior continua sendo a conta pelo teto', () => {
      const provedor = provedorDe('openai');
      const m = modelo('gpt-6.2-astra');
      const { tipico: tt, maximo: tm } = tokensDeEntrada();
      const e = estimarCustos(provedor, m, preco);

      expect(e.partida.soTeto).toBe(true);
      expect(e.casoBenchessmark.soTeto).toBe(true);
      const chamada = (tokens: number): number => (tokens * preco.entradaUsdPorMilhao + 25_000 * preco.saidaUsdPorMilhao) / 1e6;
      expect(e.partida.pior).toBeCloseTo(40 * 3 * chamada(tm), 12);
      expect(e.casoBenchessmark.pior).toBeCloseTo(3 * chamada(tt), 12);
      expect(estimarSerie(5, e.partida).soTeto).toBe(true);
    });

    it.each(['gpt-6-luna', 'gpt-6.1-terra'])('%s (raciocínio desligado) não marca soTeto', id => {
      const e = estimarCustos(provedorDe('openai'), modelo(id), preco);
      expect('soTeto' in e.partida).toBe(false);
      expect('soTeto' in e.casoBenchessmark).toBe(false);
    });

    describe('custo da série no benchmark headless (somarFaixas + textoCustoSerie)', () => {
      it('sem lado marcado: o texto de sempre, "~US$ X a US$ Y"', () => {
        const total = somarFaixas([{ tipico: 0.1, pior: 0.3 }, { tipico: 0.02, pior: 0.5 }]);
        expect('soTeto' in total).toBe(false);
        expect(textoCustoSerie(total)).toBe('~US$ 0.120 a US$ 0.800');
        expect(textoCustoSerie({ tipico: 1.5, pior: 12.25 })).toBe('~US$ 1.50 a US$ 12.25');
      });

      it('com um lado marcado (teto elevado pelo raciocínio): só o teto, "até US$ Y"', () => {
        const astra = estimarSerie(4, estimarCustos(provedorDe('openai'), modelo('gpt-6.2-astra'), preco).partida);
        const luna = estimarSerie(4, estimarCustos(provedorDe('openai'), modelo('gpt-6-luna'), preco).partida);
        const total = somarFaixas([astra, luna]);
        expect(total.soTeto).toBe(true);
        expect(total.pior).toBeCloseTo(astra.pior + luna.pior, 12);
        expect(textoCustoSerie(total)).toBe(`até US$ ${(astra.pior + luna.pior).toFixed(2)}`);
        expect(textoCustoSerie({ tipico: 0.1, pior: 0.5, soTeto: true })).toBe('até US$ 0.500');
      });
    });

    it('preço zero de entrada ainda estima só a saída', () => {
      const e = estimarCustos(provedorDe('openai'), modelo('m'), { entradaUsdPorMilhao: 0, saidaUsdPorMilhao: 10 });

      expect(e.casoBenchessmark.tipico).toBeCloseTo((1024 * 10) / 1e6, 12);
    });

    it('estimarSerie(4, {tipico:0.1,pior:0.3}) → {tipico:0.4,pior:1.2}', () => {
      const serie = estimarSerie(4, { tipico: 0.1, pior: 0.3 });

      expect(serie.tipico).toBeCloseTo(0.4, 12);
      expect(serie.pior).toBeCloseTo(1.2, 12);
    });
  });

  describe('GET /api/jogo/modelos', () => {
    function gravarProvedores(): ProvedorInterno[] {
      const banco = lerBanco();
      banco.provedores = [
        provedorDe('openai', { nome: 'OpenAI', chave: 'sk-segredo-123', modelos: [modelo('gpt-6.2-astra', { liberado: true, padrao: true }), modelo('modelo-sem-preco', { liberado: true })] }),
        provedorDe('llamacpp', { nome: 'llama.cpp local', autenticacao: 'nenhuma', modelos: [modelo('qwen-local', { liberado: true })] })
      ];
      salvarBanco(banco);
      return banco.provedores;
    }

    beforeEach(() => {
      vi.mocked(atualizarPrecos).mockClear();
    });

    afterEach(() => {
      // Volta a passar para a função de verdade e descarta qualquer troca "uma vez" que a rota não tenha consumido.
      vi.mocked(atualizarPrecos).mockReset();
    });

    it('traz preco e estimativa quando o preço é conhecido, nenhum campo chave e não espera a atualização', async () => {
      await atualizarPrecos({ fetch: rede().fetch });
      const provedores = gravarProvedores();
      // A atualização que a rota dispara fica pendurada para sempre: a lista tem de sair mesmo assim.
      vi.mocked(atualizarPrecos).mockImplementationOnce(() => new Promise<void>(() => undefined));

      const resposta = await request(app).get('/api/jogo/modelos');

      expect(resposta.status).toBe(200);
      expect(atualizarPrecos).toHaveBeenCalledTimes(2); // a do teste e a da rota
      const texto = JSON.stringify(resposta.body);
      expect(texto).not.toContain('chave');
      expect(texto).not.toContain('sk-segredo-123');
      const modelos = resposta.body.modelos as Array<Record<string, unknown>>;
      expect(modelos.map(m => m.nome)).toEqual(['gpt-6.2-astra', 'modelo-sem-preco', 'qwen-local']);
      const [comPreco, semPreco, local] = modelos;
      expect(comPreco.preco).toEqual({ entradaUsdPorMilhao: 8, saidaUsdPorMilhao: 40 });
      expect(comPreco.estimativa).toEqual(estimarCustos(provedores[0], provedores[0].modelos[0], { entradaUsdPorMilhao: 8, saidaUsdPorMilhao: 40 }));
      for (const sem of [semPreco, local]) {
        expect('preco' in sem).toBe(false);
        expect('estimativa' in sem).toBe(false);
      }
    });

    it('sem rede e sem cache a lista sai igual, só que sem preço', async () => {
      gravarProvedores();
      vi.mocked(atualizarPrecos).mockImplementationOnce(() => Promise.resolve());

      const resposta = await request(app).get('/api/jogo/modelos');

      expect(resposta.status).toBe(200);
      const modelos = resposta.body.modelos as Array<Record<string, unknown>>;
      expect(modelos.map(m => m.nome)).toEqual(['gpt-6.2-astra', 'modelo-sem-preco', 'qwen-local']);
      expect(modelos.some(m => 'preco' in m || 'estimativa' in m)).toBe(false);
    });
  });

  describe('primeira conexão usa os preços (R1)', () => {
    it('sem nenhum modelo sugerido na lista, libera os 3 mais baratos com preço conhecido', async () => {
      // O roteador (-1) e o gratuito (0 e 0) não têm preço conhecido e não entram, mesmo "custando menos".
      const lista = {
        data: [
          entradaOpenRouter('x/caro', '0.00001', '0.00003'),
          entradaOpenRouter('x/medio', '0.000001', '0.000005'),
          entradaOpenRouter('x/barato', '0.0000001', '0.0000005'),
          entradaOpenRouter('x/baratissimo', '0.00000005', '0.0000002'),
          entradaOpenRouter('x/roteador', '-1', '-1'),
          entradaOpenRouter('x/gratis', '0', '0'),
          entradaOpenRouter('x/medio-barato', '0.0000002', '0.000001')
        ]
      };
      await atualizarPrecos({ fetch: rede(undefined, lista).fetch, agora: () => T0 });
      const modelos = ['x/caro', 'x/medio', 'x/roteador', 'x/gratis', 'x/barato', 'x/baratissimo', 'x/medio-barato'].map(id => modelo(id));

      const resposta = await conectarComChave({ tipo: 'openrouter', chave: 'sk-abc' }, { buscar: async () => ({ modelos, usouFallback: false }) });

      const liberados = resposta.provedor.modelos.filter(m => m.liberado).map(m => m.id);
      expect(liberados.sort()).toEqual(['x/baratissimo', 'x/barato', 'x/medio-barato']);
    });
  });
});
