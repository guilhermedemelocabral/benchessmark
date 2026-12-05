import { Chess } from 'chess.js';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import type { FaixaUsd, ModeloAdministrativo, PrecoModelo, TipoProvedor } from '../src/types';
import { type CandidatoModelo, type EntradaJogada, limiteSaidaPara, promptBase, tetoIncluiRaciocinio } from './providers';
import { fetchProtegido } from './security';
import { pastaDados, type ProvedorInterno } from './store';

/**
 * Preços dos modelos, tirados de dois catálogos públicos e guardados em <pasta de dados>/precos.json.
 *
 * Unidades (conferidas em 2026-12-05):
 * - models.dev (`/api.json`): `cost.input` e `cost.output` em USD por milhão de tokens
 *   (https://github.com/sst/models.dev/blob/dev/README.md, "Cost per million input tokens (USD)").
 * - OpenRouter (`/api/v1/models`): `pricing.prompt` e `pricing.completion` em USD por token, como texto
 *   (https://openrouter.ai/docs/api-reference/models/get-models, "Price in USD per token for prompt (input) processing").
 *   Aqui viram USD por milhão (× 1e6).
 */
const URL_MODELS_DEV = 'https://models.dev/api.json';
const URL_OPENROUTER = 'https://openrouter.ai/api/v1/models';
/** O models.dev tem 6,5 MiB em 2026-12-05 e o padrão de fetchProtegido (1 MiB) o derrubaria. */
const MAXIMO_BYTES_MODELS_DEV = 16 * 1024 * 1024;
/** A lista da OpenRouter tem 0,9 MiB em 2026-12-05. */
const MAXIMO_BYTES_OPENROUTER = 4 * 1024 * 1024;
const TEMPO_LIMITE_DOWNLOAD_MS = 30_000;
const VALIDADE_MS = 24 * 3_600_000;
/**
 * Depois de uma falha, o catálogo que falhou não é tentado de novo por este tempo. A rota que dispara a atualização é pública e
 * sem limite por IP: sem essa espera, cada visita durante uma falha rápida (DNS, 500, corpo irreconhecível) viraria um novo download
 * de até 6,8 MB e mais linhas no log.
 */
const ESPERA_APOS_FALHA_MS = 10 * 60_000;

type Fonte = 'modelsdev' | 'openrouter';

/**
 * Onde cada tipo de provedor tem preço. `provedor` é a chave do models.dev (conferida ao vivo em 2026-12-05) ou, na OpenRouter,
 * o rótulo do catálogo único. O Step Plan global (`api.stepfun.ai/step_plan/v1`, o endereço do tipo `stepfun`) é `stepfun-ai-step-plan`;
 * `stepfun-step-plan` é o da China (`api.stepfun.com`). Nenhum dos dois traz preço por token hoje, então o tipo `stepfun` fica sem preço.
 * `llamacpp` e `personalizado` não têm catálogo.
 */
const ORIGEM_DO_TIPO: Partial<Record<TipoProvedor, { fonte: Fonte; provedor: string }>> = {
  openai: { fonte: 'modelsdev', provedor: 'openai' },
  anthropic: { fonte: 'modelsdev', provedor: 'anthropic' },
  google: { fonte: 'modelsdev', provedor: 'google' },
  'minimax-openai': { fonte: 'modelsdev', provedor: 'minimax' },
  'minimax-anthropic': { fonte: 'modelsdev', provedor: 'minimax' },
  stepfun: { fonte: 'modelsdev', provedor: 'stepfun-ai-step-plan' },
  'opencode-zen': { fonte: 'modelsdev', provedor: 'opencode' },
  'opencode-go': { fonte: 'modelsdev', provedor: 'opencode-go' },
  openrouter: { fonte: 'openrouter', provedor: 'openrouter' }
};

const CHAVES_MODELS_DEV = [...new Set(Object.values(ORIGEM_DO_TIPO).flatMap(o => o.fonte === 'modelsdev' ? [o.provedor] : []))];

/** `provedor → modelo → preço`. */
type Catalogo = Record<string, Record<string, PrecoModelo>>;

const precoSchema = z.object({
  entradaUsdPorMilhao: z.number().min(0),
  saidaUsdPorMilhao: z.number().positive(),
  contexto: z.number().positive().optional()
});
/** Cada catálogo guarda a hora do último download bem-sucedido, para vencer e falhar sozinho. */
const fonteSchema = z.object({ atualizadoEm: z.number(), catalogo: z.record(z.string(), z.record(z.string(), precoSchema)) });
const cacheSchema = z.object({ versao: z.literal(1), modelsdev: fonteSchema.optional(), openrouter: fonteSchema.optional() });
type CachePrecos = z.infer<typeof cacheSchema>;
type FonteCache = z.infer<typeof fonteSchema>;

/**
 * Um preço só conta se der para usá-lo: saída maior que zero e entrada de zero para cima. Sem isso o plano B da primeira conexão
 * (os mais baratos) liberaria embeddings e roteadores: a OpenRouter lista `openrouter/auto` com preço -1, os gratuitos têm 0 e 0
 * (ficam "desconhecidos" aqui, de propósito) e o `cost.input` do models.dev é obrigatório pela doc, então a falta dele também vale como desconhecido.
 */
function montarPreco(entrada: unknown, saida: unknown, contexto: unknown): PrecoModelo | null {
  if (typeof entrada !== 'number' || !Number.isFinite(entrada) || entrada < 0) return null;
  if (typeof saida !== 'number' || !Number.isFinite(saida) || saida <= 0) return null;
  if (typeof contexto === 'number' && Number.isFinite(contexto) && contexto > 0) {
    return { entradaUsdPorMilhao: entrada, saidaUsdPorMilhao: saida, contexto };
  }
  return { entradaUsdPorMilhao: entrada, saidaUsdPorMilhao: saida };
}

function objeto(valor: unknown): Record<string, unknown> {
  return valor && typeof valor === 'object' && !Array.isArray(valor) ? valor as Record<string, unknown> : {};
}

function temPreco(catalogo: Catalogo): boolean {
  return Object.values(catalogo).some(modelos => Object.keys(modelos).length > 0);
}

function lerModelsDev(dados: unknown): Catalogo {
  const raiz = objeto(dados);
  const catalogo: Catalogo = {};
  for (const chave of CHAVES_MODELS_DEV) {
    const modelos = objeto(objeto(raiz[chave]).models);
    catalogo[chave] = Object.fromEntries(Object.entries(modelos).flatMap(([id, registro]) => {
      const dadosDoModelo = objeto(registro);
      const custo = objeto(dadosDoModelo.cost);
      const preco = montarPreco(custo.input, custo.output, objeto(dadosDoModelo.limit).context);
      return preco ? [[id, preco] as const] : [];
    }));
  }
  if (!temPreco(catalogo)) throw new Error('o catálogo não trouxe nenhum preço reconhecível');
  return catalogo;
}

/** "0.000008" (USD por token) → 8 (USD por milhão), sem o resto de ponto flutuante de 0.0000000503 × 1e6. */
function usdPorMilhao(usdPorToken: unknown): number | undefined {
  if (typeof usdPorToken !== 'string' || !usdPorToken.trim()) return undefined;
  const valor = Number(usdPorToken) * 1e6;
  return Number.isFinite(valor) ? Number(valor.toPrecision(12)) : undefined;
}

function lerOpenRouter(dados: unknown): Catalogo {
  const lista = objeto(dados).data;
  if (!Array.isArray(lista)) throw new Error('o catálogo não veio no formato esperado');
  const catalogo: Catalogo = {
    openrouter: Object.fromEntries(lista.flatMap(item => {
      const registro = objeto(item);
      if (typeof registro.id !== 'string' || !registro.id) return [];
      const tarifa = objeto(registro.pricing);
      const preco = montarPreco(usdPorMilhao(tarifa.prompt), usdPorMilhao(tarifa.completion), registro.context_length);
      return preco ? [[registro.id, preco] as const] : [];
    }))
  };
  if (!temPreco(catalogo)) throw new Error('o catálogo não trouxe nenhum preço reconhecível');
  return catalogo;
}

function arquivoDoCache(): string {
  return resolve(pastaDados(), 'precos.json');
}

/**
 * O cache em memória vale enquanto o arquivo no disco continuar igual ao que havia quando ele foi guardado (`assinatura`: data e
 * tamanho, ou `null` se não havia arquivo). Quando a gravação falha, o catálogo baixado fica aqui mesmo assim, ao lado do arquivo
 * que estava no disco (ou da falta dele). A pasta de dados pode trocar nos testes, por isso o caminho também entra na conta.
 */
let memoria: { arquivo: string; assinatura: string | null; cache: CachePrecos } | null = null;

function assinaturaDo(arquivo: string): string | null {
  try {
    const estado = statSync(arquivo);
    return `${estado.mtimeMs}:${estado.size}`;
  } catch {
    return null;
  }
}

function lerCache(): CachePrecos | null {
  const arquivo = arquivoDoCache();
  const assinatura = assinaturaDo(arquivo);
  if (memoria?.arquivo === arquivo && memoria.assinatura === assinatura) return memoria.cache;
  if (assinatura === null) return null;
  try {
    const lido = cacheSchema.safeParse(JSON.parse(readFileSync(arquivo, 'utf8')));
    if (!lido.success) return null;
    memoria = { arquivo, assinatura, cache: lido.data };
    return lido.data;
  } catch {
    // Ilegível: vale como sem cache (a próxima atualização o refaz).
    return null;
  }
}

/** Grava o cache no disco e o guarda em memória. Se o disco não aceitar a gravação, o catálogo baixado continua valendo em memória. */
function gravarCache(cache: CachePrecos): void {
  const arquivo = arquivoDoCache();
  const temporario = `${arquivo}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(arquivo), { recursive: true });
    // Grava num arquivo ao lado e troca de nome: quem lê nunca vê o arquivo pela metade.
    writeFileSync(temporario, JSON.stringify(cache));
    renameSync(temporario, arquivo);
  } catch (erro) {
    try { rmSync(temporario, { force: true }); } catch { /* sem o que limpar */ }
    console.error(`[precos] Não foi possível guardar os preços em disco; valem só até o servidor reiniciar: ${motivo(erro)}`);
  }
  memoria = { arquivo, assinatura: assinaturaDo(arquivo), cache };
}

/** Quando cada catálogo falhou pela última vez, por pasta de dados (trocar a pasta zera a espera). */
let falhas: { pasta: string; em: Partial<Record<Fonte, number>> } = { pasta: '', em: {} };

function falhasDaPasta(): Partial<Record<Fonte, number>> {
  const pasta = pastaDados();
  if (falhas.pasta !== pasta) falhas = { pasta, em: {} };
  return falhas.em;
}

/** Ainda dentro da espera depois da última falha. Relógio que andou para trás não conta como espera (senão prenderia a fonte). */
function esperandoAposFalha(falhouEm: number | undefined, agora: number): boolean {
  return falhouEm !== undefined && agora >= falhouEm && agora - falhouEm < ESPERA_APOS_FALHA_MS;
}

function vencida(fonte: FonteCache | undefined, agora: number): boolean {
  // Relógio que andou para trás (idade negativa) também vence: senão um cache de "futuro" ficaria fresco para sempre.
  return !fonte || agora < fonte.atualizadoEm || agora - fonte.atualizadoEm >= VALIDADE_MS;
}

function motivo(erro: unknown): string {
  return erro instanceof Error ? erro.message : 'falha desconhecida';
}

interface ContextoDeAtualizacao {
  buscar: typeof fetchProtegido;
  agora: number;
  atual: CachePrecos | null;
  falhas: Partial<Record<Fonte, number>>;
}

/** Baixa um catálogo se o cache dele venceu e ele não está na espera de uma falha recente; `undefined` se não baixou ou se falhou. */
async function renovar(
  fonte: Fonte,
  nome: string,
  contexto: ContextoDeAtualizacao,
  endereco: string,
  maximoBytes: number,
  ler: (dados: unknown) => Catalogo
): Promise<FonteCache | undefined> {
  const { buscar, agora, atual, falhas: falhouEm } = contexto;
  if (!vencida(atual?.[fonte], agora) || esperandoAposFalha(falhouEm[fonte], agora)) return undefined;
  try {
    // Só endereços públicos fixos: nada aqui vem do usuário.
    const resposta = await buscar(endereco, { timeoutMs: TEMPO_LIMITE_DOWNLOAD_MS, tipo: 'personalizado', maximoBytes, headers: { Accept: 'application/json' } });
    if (resposta.status < 200 || resposta.status >= 300) throw new Error(`o catálogo respondeu com o código ${resposta.status}`);
    const nova = { atualizadoEm: agora, catalogo: ler(resposta.dados) };
    delete falhouEm[fonte];
    return nova;
  } catch (erro) {
    falhouEm[fonte] = agora;
    console.error(`[precos] Não foi possível atualizar os preços (${nome}): ${motivo(erro)}`);
    return undefined;
  }
}

export interface DependenciasPrecos {
  fetch?: typeof fetchProtegido;
  agora?: () => number;
}

async function executarAtualizacao(deps: DependenciasPrecos): Promise<void> {
  try {
    const atual = lerCache();
    const contexto: ContextoDeAtualizacao = { buscar: deps.fetch ?? fetchProtegido, agora: (deps.agora ?? Date.now)(), atual, falhas: falhasDaPasta() };
    const [modelsdev, openrouter] = await Promise.all([
      renovar('modelsdev', 'models.dev', contexto, URL_MODELS_DEV, MAXIMO_BYTES_MODELS_DEV, lerModelsDev),
      renovar('openrouter', 'OpenRouter', contexto, URL_OPENROUTER, MAXIMO_BYTES_OPENROUTER, lerOpenRouter)
    ]);
    // Nada novo (tudo fresco, em espera ou falhou): o arquivo fica como está.
    if (!modelsdev && !openrouter) return;
    gravarCache({ versao: 1, modelsdev: modelsdev ?? atual?.modelsdev, openrouter: openrouter ?? atual?.openrouter });
  } catch (erro) {
    console.error(`[precos] Não foi possível atualizar os preços: ${motivo(erro)}`);
  }
}

let emAndamento: Promise<void> | null = null;

/**
 * Baixa os catálogos de preço e guarda o recorte em precos.json. Cada catálogo é baixado no máximo a cada 24 h; se a rede falhar,
 * o último arquivo continua valendo, e sem arquivo o preço fica desconhecido. Nunca lança: quem chama pode fazer `void atualizarPrecos()`.
 * Chamadas simultâneas dividem uma só ida à rede.
 */
export function atualizarPrecos(deps: DependenciasPrecos = {}): Promise<void> {
  emAndamento ??= executarAtualizacao(deps).finally(() => { emAndamento = null; });
  return emAndamento;
}

/** Preço do modelo, ou `null` se o tipo não tem catálogo, o modelo não está nele ou o preço não é utilizável (ver `montarPreco`). */
export function precoDoModelo(tipo: TipoProvedor, idModelo: string): PrecoModelo | null {
  const origem = ORIGEM_DO_TIPO[tipo];
  if (!origem) return null;
  const catalogo = lerCache()?.[origem.fonte]?.catalogo[origem.provedor];
  if (!catalogo) return null;
  // O Google nomeia os modelos `models/<id>` no catálogo nativo; o models.dev não usa o prefixo.
  const ids = tipo === 'google' ? [idModelo, idModelo.replace(/^models\//, '')] : [idModelo];
  const id = ids.find(candidato => Object.hasOwn(catalogo, candidato));
  return id === undefined ? null : { ...catalogo[id] };
}

const LANCES_POR_PARTIDA = 40;
/** As tentativas de `escolherJogada`: 1 no caso típico e até 3 no pior. */
const CHAMADAS_NO_PIOR_CASO = 3;
const CARACTERES_POR_TOKEN = 4;
/** O corte que `promptBase` aplica ao PGN (`pgn.slice(-6000)`). */
const CARACTERES_DO_PGN_MAXIMO = 6000;

/** Meio-jogo do caso `meio-jogo-complexo` do Benchessmark: posição com bastante lance legal, como as de um meio de partida. */
const FEN_DE_REFERENCIA = 'r2q1rk1/ppp2ppp/2npbn2/8/2BPP3/2N2N2/PP3PPP/R1BQR1K1 w - - 0 10';
/** Dez lances: o máximo que `varianteParaSan` deixa entrar em cada candidata. */
const LINHA_DE_REFERENCIA = ['Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5'];

/**
 * Prompt de uma chamada de referência, montado por `promptBase` com dez candidatas (cada uma com nota e linha de dez lances),
 * que é o tamanho do modo `orientado`. Só o PGN muda entre o caso típico e o pior.
 */
export function promptDeReferencia(pgn: string): { sistema: string; usuario: string } {
  const jogo = new Chess(FEN_DE_REFERENCIA);
  const candidatos: CandidatoModelo[] = jogo.moves({ verbose: true }).slice(0, 10).map((movimento, indice) => ({
    codigo: `J${String(indice + 1).padStart(2, '0')}`,
    uci: `${movimento.from}${movimento.to}${movimento.promotion || ''}`,
    san: movimento.san,
    ordem: indice + 1,
    avaliacaoCp: 25,
    profundidade: 18,
    varianteSan: LINHA_DE_REFERENCIA
  }));
  const entrada: EntradaJogada = {
    fen: FEN_DE_REFERENCIA, pgn, cor: 'w', estilo: 'equilibrado', assistencia: 'orientado',
    tempoBrancas: 600_000, tempoPretas: 600_000, controle: 'Rápida · 10 minutos'
  };
  return promptBase({ ...entrada, candidatos, tabuleiro: jogo.ascii() });
}

function tokensDoPrompt(prompt: { sistema: string; usuario: string }): number {
  return Math.ceil((prompt.sistema.length + prompt.usuario.length) / CARACTERES_POR_TOKEN);
}

let tokensMedidos: { tipico: number; maximo: number } | undefined;

/** Tokens de entrada de uma chamada: `tipico` com o PGN do primeiro lance e `maximo` com o PGN no corte de 6000 caracteres. */
export function tokensDeEntrada(): { tipico: number; maximo: number } {
  tokensMedidos ??= {
    tipico: tokensDoPrompt(promptDeReferencia('')),
    maximo: tokensDoPrompt(promptDeReferencia('x'.repeat(CARACTERES_DO_PGN_MAXIMO)))
  };
  return { ...tokensMedidos };
}

/**
 * Estimativa em US$, não a fatura: a saída é sempre o teto do pedido (`limiteSaidaPara`) e a entrada é a medida em `tokensDeEntrada`.
 * - partida: 40 lances; típico = 1 chamada por lance com a entrada típica; pior = 3 chamadas por lance com a entrada máxima;
 * - caso do Benchessmark: entrada sem PGN, 1 chamada (típico) ou 3 (pior).
 * Se o teto foi elevado porque o raciocínio conta nele (`tetoIncluiRaciocinio`), as faixas levam `soTeto`: o típico pelo teto
 * seria um palpite inflado, e a interface mostra só o pior caso (Ruling R13).
 */
export function estimarCustos(
  provedor: ProvedorInterno,
  modelo: ModeloAdministrativo,
  preco: PrecoModelo
): { partida: FaixaUsd; casoBenchessmark: FaixaUsd } {
  const { tipico, maximo } = tokensDeEntrada();
  const saida = limiteSaidaPara(provedor, modelo);
  const umaChamada = (tokensDeEntradaDaChamada: number): number =>
    (tokensDeEntradaDaChamada * preco.entradaUsdPorMilhao + saida * preco.saidaUsdPorMilhao) / 1e6;
  const marca = tetoIncluiRaciocinio(provedor, modelo) ? { soTeto: true as const } : {};
  return {
    partida: { tipico: LANCES_POR_PARTIDA * umaChamada(tipico), pior: LANCES_POR_PARTIDA * CHAMADAS_NO_PIOR_CASO * umaChamada(maximo), ...marca },
    casoBenchessmark: { tipico: umaChamada(tipico), pior: CHAMADAS_NO_PIOR_CASO * umaChamada(tipico), ...marca }
  };
}

/** Custo de uma série de `partidas` partidas iguais. Mantém o `soTeto`. */
export function estimarSerie(partidas: number, partida: FaixaUsd): FaixaUsd {
  return { tipico: partidas * partida.tipico, pior: partidas * partida.pior, ...(partida.soTeto ? { soTeto: true as const } : {}) };
}

/** Soma de várias faixas (os lados de uma série); leva `soTeto` se alguma tiver. */
export function somarFaixas(faixas: FaixaUsd[]): FaixaUsd {
  return {
    tipico: faixas.reduce((soma, faixa) => soma + faixa.tipico, 0),
    pior: faixas.reduce((soma, faixa) => soma + faixa.pior, 0),
    ...(faixas.some(faixa => faixa.soTeto) ? { soTeto: true as const } : {})
  };
}

function dolaresDoTerminal(valor: number): string {
  return valor.toFixed(valor < 1 ? 3 : 2);
}

/** Custo da série no benchmark headless: "~US$ X a US$ Y" (típico a pior), ou só o teto, "até US$ Y", com `soTeto` (Ruling R13). */
export function textoCustoSerie(total: FaixaUsd): string {
  if (total.soTeto) return `até US$ ${dolaresDoTerminal(total.pior)}`;
  return `~US$ ${dolaresDoTerminal(total.tipico)} a US$ ${dolaresDoTerminal(total.pior)}`;
}
