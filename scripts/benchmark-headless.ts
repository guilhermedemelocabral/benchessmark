/**
 * Benchmark headless (sem UI).
 *
 * Exemplos:
 *   npx tsx scripts/benchmark-headless.ts --ajuda
 *   npx tsx scripts/benchmark-headless.ts --a lc0 --b aleatorio --partidas 2 --nivel 1600
 *   npx tsx scripts/benchmark-headless.ts --a modelo --modelo-a ID_PUBLICO --b lc0 --partidas 4
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { encerrarLc0, statusLc0 } from '../server/lc0';
import { type LadoBench, rodarBenchmark } from '../server/benchmark';
import { atualizarPrecos, estimarCustos, estimarSerie, precoDoModelo } from '../server/precos';
import { idPublico, lerBanco } from '../server/store';
import type { FaixaUsd, NivelClassico } from '../src/types';

function arg(nome: string, def?: string): string | undefined {
  const i = process.argv.indexOf(nome);
  if (i < 0) return def;
  return process.argv[i + 1] ?? def;
}

function tem(flag: string): boolean {
  return process.argv.includes(flag);
}

function ajuda() {
  console.log(`
Benchmark headless — Xeque Régio

Uso:
  npx tsx scripts/benchmark-headless.ts [opções]

Opções:
  --a <lc0|modelo|aleatorio>     Lado A (padrão: lc0)
  --b <lc0|modelo|aleatorio>     Lado B (padrão: aleatorio)
  --modelo-a <idPublico>         Obrigatório se --a modelo
  --modelo-b <idPublico>         Obrigatório se --b modelo
  --nivel <nivel>                400|800|1000|…|2500|maximo (padrão: 1600)
  --partidas <n>                 1–32 (padrão: 2)
  --limite <plies>               limite de lances (padrão: 120)
  --sem-inverter                 não alterna cores
  --saida <arquivo.json>         grava relatório
  --ajuda

Notas:
  - Stockfish WASM não roda neste headless; use o benchmark assistido na UI ou Leela/modelo/aleatório.
  - Modelos precisam estar liberados na administração com chave configurada.
  - Com lado modelo, mostra antes de rodar o custo estimado da série (estimativa; a fatura do provedor é que vale).
  - Lc0 usa a GPU local (motores/).
`);
}

function montar(tipo: string, nomeBase: string, modeloId?: string, nivel?: NivelClassico): LadoBench {
  if (tipo === 'lc0') return { tipo: 'lc0', nome: `Leela/${nivel || '1600'}`, nivel: nivel || '1600' };
  if (tipo === 'aleatorio') return { tipo: 'aleatorio', nome: 'Aleatório' };
  if (tipo === 'modelo') {
    if (!modeloId) throw new Error(`Informe --modelo-${nomeBase === 'A' ? 'a' : 'b'} para o lado modelo.`);
    return { tipo: 'modelo', nome: `Modelo:${modeloId.slice(0, 8)}`, modeloPublicoId: modeloId, estilo: 'equilibrado' };
  }
  throw new Error(`Tipo inválido: ${tipo}`);
}

function encontrarModelo(modeloPublicoId: string) {
  for (const provedor of lerBanco().provedores) {
    const modelo = provedor.modelos.find((item) => item.liberado && idPublico(provedor.id, item.id) === modeloPublicoId);
    if (modelo && provedor.ativo) return { provedor, modelo };
  }
  return null;
}

function dolares(valor: number): string {
  return valor.toFixed(valor < 1 ? 3 : 2);
}

/** `~US$ X a US$ Y` somando os lados modelo, `preço desconhecido` se algum não tiver preço, ou `null` se nenhum lado é modelo. */
async function custoEstimadoDaSerie(lados: LadoBench[], partidas: number): Promise<string | null> {
  const modelos = lados.filter((lado) => lado.tipo === 'modelo');
  if (!modelos.length) return null;
  await atualizarPrecos();
  let total: FaixaUsd = { tipico: 0, pior: 0 };
  for (const lado of modelos) {
    const achado = lado.modeloPublicoId ? encontrarModelo(lado.modeloPublicoId) : null;
    const preco = achado ? precoDoModelo(achado.provedor.tipo, achado.modelo.id) : null;
    if (!achado || !preco) return 'preço desconhecido';
    const serie = estimarSerie(partidas, estimarCustos(achado.provedor, achado.modelo, preco).partida);
    total = { tipico: total.tipico + serie.tipico, pior: total.pior + serie.pior };
  }
  return `~US$ ${dolares(total.tipico)} a US$ ${dolares(total.pior)}`;
}

async function main() {
  if (tem('--ajuda') || tem('-h')) {
    ajuda();
    return;
  }

  const tipoA = (arg('--a', 'lc0') || 'lc0').toLowerCase();
  const tipoB = (arg('--b', 'aleatorio') || 'aleatorio').toLowerCase();
  const nivel = (arg('--nivel', '1600') || '1600') as NivelClassico;
  const partidas = Number(arg('--partidas', '2') || 2);
  const limite = Number(arg('--limite', '120') || 120);
  const modeloA = arg('--modelo-a');
  const modeloB = arg('--modelo-b');
  const saida = arg('--saida');
  const inverter = !tem('--sem-inverter');

  if (tipoA === 'lc0' || tipoB === 'lc0') {
    const st = statusLc0();
    if (!st.disponivel) {
      console.error('Lc0 indisponível:', st.motivo);
      process.exit(2);
    }
    console.log('Lc0 OK:', st.backend, st.rede);
  }

  const a = montar(tipoA, 'A', modeloA, nivel);
  const b = montar(tipoB, 'B', modeloB, nivel);

  console.log(`Benchmark: ${a.nome} × ${b.nome} | ${partidas} partidas | limite ${limite}`);
  const custo = await custoEstimadoDaSerie([a, b], partidas);
  if (custo) console.log(`Custo estimado da série: ${custo}`);
  const rel = await rodarBenchmark({
    brancas: a,
    pretas: b,
    partidas,
    limiteLances: limite,
    inverterCores: inverter
  });

  console.log('\n=== RESULTADO ===');
  console.log(`${rel.rotuloA} ${rel.pontosA} × ${rel.pontosB} ${rel.rotuloB} (${rel.empates} empates)`);
  for (const p of rel.partidas) {
    console.log(`  #${p.indice + 1} ${p.nomeBrancas} vs ${p.nomePretas}: ${p.motivo} (${p.lances} lances)`);
  }

  if (saida) {
    const path = resolve(process.cwd(), saida);
    writeFileSync(path, JSON.stringify(rel, null, 2), 'utf8');
    console.log('Relatório:', path);
  }

  encerrarLc0();
}

main().catch((e) => {
  console.error(e);
  encerrarLc0();
  process.exit(1);
});
