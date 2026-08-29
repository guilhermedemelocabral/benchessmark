import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const script = resolve('motores', 'stockfish-18', 'stockfish-18.cjs');
if (!existsSync(script)) throw new Error('Execute npm run preparar:stockfish antes do teste.');

const processo = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'] });
let buffer = '';
let nome = '';
let melhor = '';
const limite = setTimeout(() => {
  processo.kill();
  console.error('O Stockfish 18 não respondeu dentro do limite.');
  process.exitCode = 1;
}, 25_000);

function enviar(comando) {
  processo.stdin.write(`${comando}\n`);
}

processo.stdout.setEncoding('utf8');
processo.stdout.on('data', trecho => {
  buffer += trecho;
  const linhas = buffer.split(/\r?\n/);
  buffer = linhas.pop() ?? '';
  for (const linha of linhas) {
    if (linha.startsWith('id name ')) nome = linha.slice(8);
    if (linha === 'uciok') {
      enviar('setoption name Threads value 2');
      enviar('setoption name Hash value 64');
      enviar('isready');
    } else if (linha === 'readyok') {
      enviar('position startpos');
      enviar('go movetime 350');
    } else if (linha.startsWith('bestmove ')) {
      melhor = linha.split(/\s+/)[1] ?? '';
      enviar('quit');
    }
  }
});
processo.stderr.setEncoding('utf8');
processo.stderr.on('data', trecho => {
  if (!/Shared memory not supported/i.test(trecho)) process.stderr.write(trecho);
});
processo.on('exit', codigo => {
  clearTimeout(limite);
  if (codigo !== 0 || !/Stockfish 18/i.test(nome) || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(melhor)) {
    console.error(`Falha no teste do motor. Nome: ${nome || 'desconhecido'}; jogada: ${melhor || 'nenhuma'}; código: ${codigo}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Motor validado: ${nome}; jogada inicial: ${melhor}.`);
});
enviar('uci');
