import type { FaixaUsd, ModeloPublico } from '../types';

/**
 * Custos em US$ para a interface, sempre pela mesma conta e formatação (usada na preparação da partida e no Benchessmark).
 * São estimativas calculadas no servidor (`estimarCustos`); o valor real vem da fatura do provedor.
 * `server/precos.ts` importa módulos do Node e não entra no navegador, por isso `multiplicarFaixa` repete a conta de `estimarSerie`.
 */

export const PRECO_DESCONHECIDO = 'preço desconhecido';

const FORMATO_USD = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const UM_CENTAVO = 0.01;

/** "US$ 0,12"; abaixo de um centavo, "< US$ 0,01". */
export function formatarUsd(valor: number): string {
  return valor < UM_CENTAVO ? '< US$ 0,01' : `US$ ${FORMATO_USD.format(valor)}`;
}

/**
 * "~US$ 0,12 a US$ 0,80" (típico a pior); pontas iguais viram uma só. Abaixo de um centavo não leva o til: "< US$ 0,01".
 * Com `soTeto`, só o pior caso: "até US$ 0,80" (o típico não foi medido).
 */
export function formatarFaixaUsd({ tipico, pior, soTeto }: FaixaUsd): string {
  if (soTeto) return pior < UM_CENTAVO ? formatarUsd(pior) : `até ${formatarUsd(pior)}`;
  const aprox = formatarUsd(tipico);
  const maximo = formatarUsd(pior);
  const prefixo = aprox.startsWith('<') ? '' : '~';
  return aprox === maximo ? `${prefixo}${aprox}` : `${prefixo}${aprox} a ${maximo}`;
}

/** `vezes` repetições de uma faixa: multiplica as duas pontas e mantém o `soTeto`. */
export function multiplicarFaixa(vezes: number, faixa: FaixaUsd): FaixaUsd {
  return { tipico: vezes * faixa.tipico, pior: vezes * faixa.pior, ...(faixa.soTeto ? { soTeto: true as const } : {}) };
}

/** Custo de uma partida do modelo, ou "preço desconhecido" quando os catálogos não o informam. */
export function rotuloCustoPartida(modelo: ModeloPublico): string {
  return modelo.estimativa ? `${formatarFaixaUsd(modelo.estimativa.partida)} por partida` : PRECO_DESCONHECIDO;
}

/**
 * `vezes` repetições de cada modelo da lista, somadas. Modelo sem preço não entra na soma e é avisado; se nenhum tem preço, o total é
 * "preço desconhecido". Se algum modelo com preço tem só o teto, o total também mostra só o teto.
 */
function rotuloSoma(vezes: number, modelos: ModeloPublico[], faixaDe: (estimativa: NonNullable<ModeloPublico['estimativa']>) => FaixaUsd): string {
  const faixas = modelos.flatMap(modelo => (modelo.estimativa ? [multiplicarFaixa(vezes, faixaDe(modelo.estimativa))] : []));
  if (!faixas.length) return PRECO_DESCONHECIDO;
  const total = formatarFaixaUsd({
    tipico: faixas.reduce((soma, faixa) => soma + faixa.tipico, 0),
    pior: faixas.reduce((soma, faixa) => soma + faixa.pior, 0),
    ...(faixas.some(faixa => faixa.soTeto) ? { soTeto: true as const } : {})
  });
  const semPreco = modelos.length - faixas.length;
  return semPreco ? `${total} (sem preço: ${semPreco} ${semPreco === 1 ? 'modelo' : 'modelos'})` : total;
}

/** Custo de rodar `casos` casos do Benchessmark em cada um dos `modelos`. */
export function rotuloCustoBenchessmark(casos: number, modelos: ModeloPublico[]): string {
  return rotuloSoma(casos, modelos, estimativa => estimativa.casoBenchessmark);
}

/**
 * Custo de uma série de `partidas` partidas: soma o custo da partida de cada lado que é modelo (lado A + lado B; o mesmo modelo nos
 * dois lados conta duas vezes, porque joga pelos dois).
 */
export function rotuloCustoSerie(partidas: number, ladosModelo: ModeloPublico[]): string {
  return rotuloSoma(partidas, ladosModelo, estimativa => estimativa.partida);
}
