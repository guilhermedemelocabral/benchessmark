import type { ProvedorAdministrativo } from '../types';

/**
 * Teto de gasto da chave criada pela OpenRouter. Doc: https://openrouter.ai/docs/guides/overview/auth/oauth
 * Um `limit` fora da regra (não positivo, ≥ 1.000.000 ou com mais de 2 casas) vira "sem limite" calado lá, então aqui ele nunca sai.
 */
export const MENSAGEM_TETO_INVALIDO =
  'Use um valor maior que zero e menor que 1.000.000, com até 2 casas decimais (por exemplo 5 ou 2,50). Deixe vazio para ficar sem teto.';

export type TetoValidado = { valido: true; valorUsd: number | null } | { valido: false; mensagem: string };

const FORMATO_TETO = /^\d{1,6}(?:[.,]\d{1,2})?$/;

/** Vazio = sem teto (`null`). Aceita vírgula ou ponto como separador decimal. */
export function validarTetoUsd(texto: string): TetoValidado {
  const limpo = texto.trim();
  if (!limpo) return { valido: true, valorUsd: null };
  if (!FORMATO_TETO.test(limpo)) return { valido: false, mensagem: MENSAGEM_TETO_INVALIDO };
  const valor = Number(limpo.replace(',', '.'));
  if (!(valor > 0) || valor >= 1_000_000) return { valido: false, mensagem: MENSAGEM_TETO_INVALIDO };
  return { valido: true, valorUsd: valor };
}

/** Valores de `expiration` aceitos pela doc da OpenRouter (conferidos na Tarefa 4). */
export const EXPIRACOES: ReadonlyArray<{ valor: string; rotulo: string }> = [
  { valor: 'never', rotulo: 'Sem validade' },
  { valor: '1-year', rotulo: '1 ano' },
  { valor: '180-days', rotulo: '180 dias' },
  { valor: '90-days', rotulo: '90 dias' },
  { valor: '30-days', rotulo: '30 dias' },
  { valor: '7-days', rotulo: '7 dias' },
  { valor: '1-day', rotulo: '1 dia' },
  { valor: '1-hour', rotulo: '1 hora' }
];

export const ENDERECO_REVOGAR_OPENROUTER = 'https://openrouter.ai/settings/keys';

export function modelosLiberados(provedor: ProvedorAdministrativo): number {
  return provedor.modelos.filter((m) => m.liberado).length;
}

/**
 * Conectado = ativo e com chave gravada, ou sem autenticação e com modelo liberado.
 * Os presets iniciais (MiniMax, llama.cpp…) existem ativos e sem chave; não contam como conectados.
 */
export function provedorConectado(provedor: ProvedorAdministrativo): boolean {
  if (!provedor.ativo) return false;
  if (provedor.chaveMascarada) return true;
  return provedor.autenticacao === 'nenhuma' && modelosLiberados(provedor) > 0;
}
