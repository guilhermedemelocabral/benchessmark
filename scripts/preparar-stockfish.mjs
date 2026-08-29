import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const pacote = require.resolve('stockfish/package.json');
const origem = join(dirname(pacote), 'bin');
const destino = resolve('motores', 'stockfish-18');
const arquivos = [
  ['stockfish-18.js', 'stockfish-18.cjs'],
  ['stockfish-18.wasm', 'stockfish-18.wasm'],
  ['stockfish-18-lite-single.js', 'stockfish-18-lite-single.cjs'],
  ['stockfish-18-lite-single.wasm', 'stockfish-18-lite-single.wasm']
];

await mkdir(destino, { recursive: true });
for (const [nomeOrigem, nomeDestino] of arquivos) {
  const entrada = join(origem, nomeOrigem);
  const saida = join(destino, nomeDestino);
  const [infoEntrada, infoSaida] = await Promise.all([
    stat(entrada),
    stat(saida).catch(() => null)
  ]);
  if (!infoSaida || infoSaida.size !== infoEntrada.size) await copyFile(entrada, saida);
}

const licenca = await readFile(join(dirname(pacote), 'Copying.txt'), 'utf8');
await writeFile(join(destino, 'LICENCA-GPL-3.txt'), licenca, 'utf8');
await writeFile(join(destino, 'VERSAO.txt'), 'Stockfish 18 · stockfish.js 18.0.8 · NNUE completo\n', 'utf8');
console.log('Stockfish 18 NNUE completo preparado em motores/stockfish-18.');
