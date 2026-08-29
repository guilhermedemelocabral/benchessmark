import { app } from '../server/index';
import { encerrarLc0, statusLc0 } from '../server/lc0';

const porta = 3011;

async function main() {
  const st = statusLc0();
  console.log('STATUS', JSON.stringify(st, null, 2));
  if (!st.disponivel) {
    console.error('Lc0 indisponível');
    process.exit(2);
  }

  await new Promise<void>((ok) => {
    const server = app.listen(porta, '127.0.0.1', () => ok());
    (globalThis as { __server?: typeof server }).__server = server;
  });
  const server = (globalThis as { __server?: ReturnType<typeof app.listen> }).__server!;

  try {
    const motores = await fetch(`http://127.0.0.1:${porta}/api/jogo/motores`).then((r) => r.json());
    console.log('MOTORES', JSON.stringify(motores, null, 2));

    const t0 = Date.now();
    const r1 = await fetch(`http://127.0.0.1:${porta}/api/jogo/motor/jogada`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        motor: 'lc0',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        nivel: '1600',
        idPartida: 'teste-pai',
        idPosicao: 'pos-1'
      })
    });
    const j1 = (await r1.json()) as { jogada?: string; mensagem?: string };
    console.log('JOGADA1', r1.status, j1, `ms=${Date.now() - t0}`);

    const t1 = Date.now();
    const r2 = await fetch(`http://127.0.0.1:${porta}/api/jogo/motor/jogada`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        motor: 'lc0',
        fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1',
        nivel: '1600',
        idPartida: 'teste-pai',
        idPosicao: 'pos-2'
      })
    });
    const j2 = (await r2.json()) as { jogada?: string; mensagem?: string };
    console.log('JOGADA2', r2.status, j2, `ms=${Date.now() - t1}`);

    const re = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
    const ok = r1.ok && r2.ok && re.test(j1.jogada || '') && re.test(j2.jogada || '');
    console.log(ok ? 'API_LC0_OK' : 'API_LC0_FAIL');
    encerrarLc0();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.exit(ok ? 0 : 1);
  } catch (erro) {
    console.error(erro);
    encerrarLc0();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.exit(1);
  }
}

void main();
