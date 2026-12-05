/**
 * Worker HTTP da Leela (Lc0) — roda nesta máquina com GPU.
 * A VPS (só CPU) chama este serviço pelo IP Tailscale.
 *
 * Uso:
 *   npm run lc0:worker
 *   ou INICIAR_LEELA_WORKER.bat
 *
 * Env:
 *   LC0_WORKER_PORT=3010
 *   LC0_WORKER_HOST=0.0.0.0
 *   LC0_WORKER_TOKEN=opcional
 *   LC0_CAMINHO / LC0_REDES / LC0_BACKEND / LC0_MINIBATCH
 */
import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { NivelClassico } from '../src/types';
import { encerrarLc0, obterMotorLc0, PERFIS_LC0, statusLc0 } from './lc0';
import { fenSchema } from './fen';

const porta = Number(process.env.LC0_WORKER_PORT || 3010);
const host = process.env.LC0_WORKER_HOST || '0.0.0.0';
const token = process.env.LC0_WORKER_TOKEN?.trim() || '';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

function auth(req: Request, res: Response, next: NextFunction) {
  if (!token) return next();
  const h = req.header('x-lc0-token') || req.header('authorization')?.replace(/^Bearer\s+/i, '');
  if (h === token) return next();
  res.status(401).json({ mensagem: 'Token do worker Leela inválido.' });
}

app.use(auth);

app.get('/saude', (_req, res) => {
  const st = statusLc0();
  res.json({
    estado: st.disponivel ? 'pronto' : 'indisponivel',
    papel: 'lc0-worker',
    ...st
  });
});

app.get('/status', (_req, res) => {
  res.json({ motor: statusLc0() });
});

const jogadaSchema = z.object({
  fen: fenSchema,
  nivel: z.enum(['400', '800', '1000', '1200', '1400', '1600', '1800', '2000', '2200', '2500', 'maximo']).default('2000'),
  tempoDisponivelMs: z.number().nonnegative().optional()
});

app.post('/jogada', async (req, res, next) => {
  const cancel = new AbortController();
  const aoFechar = () => cancel.abort();
  res.once('close', aoFechar);
  try {
    const entrada = jogadaSchema.parse(req.body);
    const st = statusLc0();
    if (!st.disponivel) {
      res.status(503).json({ mensagem: st.motivo || 'Lc0 indisponível neste worker.' });
      return;
    }
    const t0 = Date.now();
    const jogada = await obterMotorLc0().jogar({
      fen: entrada.fen,
      nivel: entrada.nivel as NivelClassico,
      tempoDisponivelMs: entrada.tempoDisponivelMs,
      signal: cancel.signal
    });
    res.json({
      jogada,
      motor: 'lc0',
      nomeMotor: 'Leela Chess Zero',
      origem: 'gpu-worker',
      duracaoMs: Date.now() - t0,
      perfil: PERFIS_LC0[entrada.nivel as NivelClassico]
    });
  } catch (erro) {
    next(erro);
  } finally {
    res.removeListener('close', aoFechar);
  }
});

app.use((erro: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const mensagem = erro instanceof Error ? erro.message : 'Erro no worker Lc0.';
  const status = /Abortado|cancel/i.test(mensagem) ? 499 : /inválid|dados/i.test(mensagem) ? 400 : 502;
  console.error(`[lc0-worker] ${mensagem}`);
  res.status(status).json({ mensagem });
});

function aoSair() {
  encerrarLc0();
  process.exit(0);
}
process.on('SIGINT', aoSair);
process.on('SIGTERM', aoSair);

app.listen(porta, host, () => {
  const st = statusLc0();
  console.log(`[lc0-worker] ouvindo em http://${host}:${porta}`);
  console.log(st.disponivel
    ? `[lc0-worker] Lc0 OK · backend ${st.backend} · rede ${st.rede}`
    : `[lc0-worker] Lc0 indisponível: ${st.motivo}`);
  if (token) console.log('[lc0-worker] autenticação por token ativa');
  else console.log('[lc0-worker] sem token (rede Tailscale confiável). Defina LC0_WORKER_TOKEN se quiser.');
});
