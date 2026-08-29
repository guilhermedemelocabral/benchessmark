/**
 * Garante os binários do Stockfish 18 em public/stockfish/.
 * 1) Copia de node_modules/stockfish/bin se existir
 * 2) Senão, baixa do release oficial nmrugg/stockfish.js no GitHub
 */
import { copyFileSync, createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const origemNpm = join(raiz, 'node_modules', 'stockfish', 'bin');
const destino = join(raiz, 'public', 'stockfish');
const RELEASE = 'https://github.com/nmrugg/stockfish.js/releases/download/v18.0.0';

/** Ordem: multi-thread full → single full → lite single (fallback). */
const arquivos = [
  'stockfish-18.js',
  'stockfish-18.wasm',
  'stockfish-18-single.js',
  'stockfish-18-single.wasm',
  'stockfish-18-lite-single.js',
  'stockfish-18-lite-single.wasm'
];

mkdirSync(destino, { recursive: true });

function ok(path) {
  try {
    return existsSync(path) && statSync(path).size > 1000;
  } catch {
    return false;
  }
}

async function baixar(url, para) {
  console.log(`[stockfish] Baixando ${url.split('/').pop()}…`);
  const resposta = await fetch(url, { redirect: 'follow' });
  if (!resposta.ok || !resposta.body) {
    throw new Error(`HTTP ${resposta.status} ao baixar ${url}`);
  }
  await pipeline(Readable.fromWeb(resposta.body), createWriteStream(para));
  const mb = (statSync(para).size / (1024 * 1024)).toFixed(1);
  console.log(`[stockfish] OK ${para.split(/[/\\]/).pop()} (${mb} MB)`);
}

async function garantir(nome) {
  const para = join(destino, nome);
  if (ok(para)) {
    const mb = (statSync(para).size / (1024 * 1024)).toFixed(1);
    console.log(`[stockfish] Já existe ${nome} (${mb} MB)`);
    return;
  }

  const deNpm = join(origemNpm, nome);
  if (ok(deNpm)) {
    copyFileSync(deNpm, para);
    const mb = (statSync(para).size / (1024 * 1024)).toFixed(1);
    console.log(`[stockfish] Copiado de npm: ${nome} (${mb} MB)`);
    return;
  }

  await baixar(`${RELEASE}/${nome}`, para);
  if (!ok(para)) throw new Error(`Arquivo inválido após download: ${nome}`);
}

let falhas = 0;
for (const nome of arquivos) {
  try {
    await garantir(nome);
  } catch (erro) {
    falhas += 1;
    console.warn(`[stockfish] Falha em ${nome}:`, erro instanceof Error ? erro.message : erro);
  }
}

const essenciais = ['stockfish-18-single.js', 'stockfish-18-single.wasm', 'stockfish-18-lite-single.js', 'stockfish-18-lite-single.wasm'];
const temEssencial = essenciais.some((n) => ok(join(destino, n))) || ok(join(destino, 'stockfish-18.js'));

if (!temEssencial) {
  console.error('[stockfish] Nenhum binário utilizável. O motor usará o minimax de reserva.');
  process.exitCode = 1;
} else {
  console.log('[stockfish] Binários prontos em public/stockfish/');
  if (falhas) console.warn(`[stockfish] ${falhas} arquivo(s) com falha (não críticos se o single/full existir).`);
}
