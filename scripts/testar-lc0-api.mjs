/**
 * Smoke test da API Lc0 (GPU). Uso: node --import tsx scripts/testar-lc0-api.mjs
 * Ou: npx tsx scripts/testar-lc0-api.ts se existir.
 */
import { createServer } from 'node:http';

// Dinâmico via tsx se rodarmos o .ts; este .mjs importa o bundle buildado se existir.
// Preferência: usar tsx no arquivo TypeScript abaixo via spawn.
console.error('Use: npx tsx scripts/testar-lc0-api.ts');
process.exit(1);
