/**
 * Instala Lc0 (CUDA12 Windows) + rede BT4-it332 (topo de elite, GPU grande) em motores/.
 * Uso: node scripts/instalar-lc0.mjs
 */
import { createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirLc0 = join(raiz, 'motores', 'lc0');
const dirRedes = join(raiz, 'motores', 'redes');
const dirTmp = join(raiz, 'motores', 'tmp');
const zipPath = join(dirTmp, 'lc0-cuda12.zip');
const LC0_URL = 'https://github.com/LeelaChessZero/lc0/releases/download/v0.32.1/lc0-v0.32.1-windows-gpu-nvidia-cuda12.zip';
/** BT4-it332 — rede de torneio (TCEC/CCC), ~4 GB VRAM. */
const REDE_URL = 'https://storage.lczero.org/files/networks-contrib/BT4-1024x15x32h-swa-6147500-policytune-332.pb.gz';
const redePath = join(dirRedes, 'bt4-it332.pb.gz');

for (const d of [dirLc0, dirRedes, dirTmp]) mkdirSync(d, { recursive: true });

async function baixar(url, para) {
  if (existsSync(para) && statSync(para).size > 1_000_000) {
    console.log(`[lc0] Já existe ${para} (${(statSync(para).size / 1e6).toFixed(1)} MB)`);
    return;
  }
  console.log(`[lc0] Baixando ${url.split('/').pop()}…`);
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status} em ${url}`);
  await pipeline(Readable.fromWeb(r.body), createWriteStream(para));
  console.log(`[lc0] OK ${(statSync(para).size / 1e6).toFixed(1)} MB → ${para}`);
}

function extrairZipWindows(zip, destino) {
  mkdirSync(destino, { recursive: true });
  // Expand-Archive via PowerShell (disponível no Windows)
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${destino.replace(/'/g, "''")}' -Force`],
    { stdio: 'inherit' }
  );
}

function acharExe(dir) {
  const stack = [dir];
  while (stack.length) {
    const atual = stack.pop();
    for (const nome of readdirSync(atual, { withFileTypes: true })) {
      const p = join(atual, nome.name);
      if (nome.isDirectory()) stack.push(p);
      else if (nome.name.toLowerCase() === 'lc0.exe') return p;
    }
  }
  return null;
}

function copiarPasta(origem, destino) {
  mkdirSync(destino, { recursive: true });
  for (const nome of readdirSync(origem, { withFileTypes: true })) {
    const de = join(origem, nome.name);
    const para = join(destino, nome.name);
    if (nome.isDirectory()) copiarPasta(de, para);
    else copyFileSync(de, para);
  }
}

await baixar(LC0_URL, zipPath);
await baixar(REDE_URL, redePath);

const extract = join(dirTmp, 'lc0-extract');
if (existsSync(extract)) rmSync(extract, { recursive: true, force: true });
extrairZipWindows(zipPath, extract);
const exe = acharExe(extract);
if (!exe) throw new Error('lc0.exe não encontrado no zip.');
const pastaExe = dirname(exe);
console.log(`[lc0] Copiando de ${pastaExe}`);
copiarPasta(pastaExe, dirLc0);

const finalExe = join(dirLc0, 'lc0.exe');
if (!existsSync(finalExe)) throw new Error('Falha ao copiar lc0.exe');
console.log(`[lc0] Pronto: ${finalExe}`);
console.log(`[lc0] Rede: ${redePath}`);
console.log('[lc0] Backend padrão: cuda-auto (defina LC0_BACKEND se precisar).');
