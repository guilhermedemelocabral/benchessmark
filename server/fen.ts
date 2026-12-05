import { validateFen } from 'chess.js';
import { z } from 'zod';

/** Só ASCII visível e espaço: nada de quebra de linha que vire outro comando UCI. */
const SO_ASCII_VISIVEL = /^[\x20-\x7e]+$/;

export function fenValido(fen: string): boolean {
  return SO_ASCII_VISIVEL.test(fen) && validateFen(fen).ok;
}

/** FEN aceito nas rotas que chegam ao motor. Um FEN legal tem no máximo ~90 caracteres. */
export const fenSchema = z
  .string()
  .min(1)
  .max(100)
  .refine(fenValido, { message: 'A posição FEN não é válida.' });

/** Última barreira antes do stdin do motor: um comando UCI é sempre uma linha só. */
export function linhaUci(comando: string): string {
  if (/[\r\n\0]/.test(comando)) throw new Error('Comando UCI recusado: contém quebra de linha.');
  return `${comando}\n`;
}
