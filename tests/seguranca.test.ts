import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { fenValido, linhaUci } from '../server/fen';
import { app, avisoProxySemToken } from '../server/index';
import { statusLc0Async } from '../server/lc0';
import { limitarPorIp } from '../server/limite';
import { idPublicoSala } from '../server/sala';

const INICIAL = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('1. FEN não vira comando UCI', () => {
  it('fenValido recusa quebra de linha e aceita FEN normal', () => {
    expect(fenValido(INICIAL)).toBe(true);
    expect(fenValido(`${INICIAL}\nquit`)).toBe(false);
    expect(fenValido(INICIAL.replace(' w ', '\nw '))).toBe(false);
    expect(fenValido('isto não é fen')).toBe(false);
  });

  it('linhaUci recusa comando com quebra de linha', () => {
    expect(linhaUci('isready')).toBe('isready\n');
    expect(() => linhaUci('position fen x\nquit')).toThrow();
  });

  it('rotas do motor devolvem 400 para FEN com comando embutido', async () => {
    const fen = `${INICIAL}\ngo infinite`;
    const jogada = await request(app).post('/api/motor/jogada').send({ fen });
    expect(jogada.status).toBe(400);
    const analise = await request(app).post('/api/motor/analisar').send({ fen });
    expect(analise.status).toBe(400);
    const legado = await request(app).post('/api/jogo/motor/jogada').send({ fen });
    expect(legado.status).toBe(400);
  });
});

describe('2. Administração não abre atrás de proxy', () => {
  const tokenAntigo = process.env.TOKEN_ADMINISTRATIVO;
  const remotaAntiga = process.env.ADMINISTRACAO_REMOTA;
  afterEach(() => {
    if (tokenAntigo === undefined) delete process.env.TOKEN_ADMINISTRATIVO;
    else process.env.TOKEN_ADMINISTRATIVO = tokenAntigo;
    if (remotaAntiga === undefined) delete process.env.ADMINISTRACAO_REMOTA;
    else process.env.ADMINISTRACAO_REMOTA = remotaAntiga;
  });

  it('sem token: pedido vindo pelo nginx (X-Forwarded-For) é recusado', async () => {
    delete process.env.TOKEN_ADMINISTRATIVO;
    const r = await request(app).get('/api/administracao/provedores').set('X-Forwarded-For', '203.0.113.9');
    expect(r.status).toBe(403);
  });

  it('sem token: Host estranho (DNS rebinding) é recusado', async () => {
    delete process.env.TOKEN_ADMINISTRATIVO;
    const r = await request(app).get('/api/administracao/provedores').set('Host', 'ataque.example');
    expect(r.status).toBe(403);
  });

  it('sem token: ADMINISTRACAO_REMOTA=true não libera pedido remoto', async () => {
    delete process.env.TOKEN_ADMINISTRATIVO;
    process.env.ADMINISTRACAO_REMOTA = 'true';
    const r = await request(app).get('/api/administracao/provedores').set('X-Real-IP', '203.0.113.9');
    expect(r.status).toBe(403);
    expect(r.body.mensagem).toMatch(/TOKEN_ADMINISTRATIVO/);
  });

  it('com token: sem o cabeçalho é 403, com o token certo passa', async () => {
    process.env.TOKEN_ADMINISTRATIVO = 'token-de-teste-com-tamanho-bom';
    const rota = '/api/benchessmark/executar-item';
    const sem = await request(app).post(rota).send({});
    expect(sem.status).toBe(403);
    const errado = await request(app).post(rota).set('x-token-administrativo', 'errado').send({});
    expect(errado.status).toBe(403);
    // Corpo vazio: passa da senha e para na validação (400), sem tocar em provedor nenhum.
    const certo = await request(app)
      .post(rota)
      .set('x-token-administrativo', 'token-de-teste-com-tamanho-bom')
      .send({});
    expect(certo.status).toBe(400);
  });
});

describe('2b. Aviso ao iniciar o servidor: proxy sem token', () => {
  it('CONFIAR_PROXY=true sem TOKEN_ADMINISTRATIVO avisa que todo visitante vira local', () => {
    const aviso = avisoProxySemToken({ CONFIAR_PROXY: 'true' });
    expect(aviso).toMatch(/TOKEN_ADMINISTRATIVO/);
    expect(aviso).toMatch(/docs\/seguranca\.md/);
  });

  it('token só com espaços conta como ausente', () => {
    expect(avisoProxySemToken({ CONFIAR_PROXY: 'true', TOKEN_ADMINISTRATIVO: '   ' })).toMatch(/TOKEN_ADMINISTRATIVO/);
  });

  it('com token, ou sem CONFIAR_PROXY, não avisa', () => {
    expect(avisoProxySemToken({ CONFIAR_PROXY: 'true', TOKEN_ADMINISTRATIVO: 'segredo' })).toBeNull();
    expect(avisoProxySemToken({})).toBeNull();
    expect(avisoProxySemToken({ CONFIAR_PROXY: 'false' })).toBeNull();
  });
});

describe('3. Sala: id público não serve de senha', () => {
  const segredoA = `segredo-a-${'1'.repeat(24)}`;
  const segredoB = `segredo-b-${'2'.repeat(24)}`;

  it('ninguém de fora vê o segredo, e o id público não joga pelo dono', async () => {
    const a = await request(app).post('/api/sala/entrar').send({ nome: 'Ana Teste', clienteId: segredoA });
    const b = await request(app).post('/api/sala/entrar').send({ nome: 'Bia Teste', clienteId: segredoB });
    expect(a.status).toBe(200);
    expect(a.body.segredo).toBe(segredoA);
    expect(a.body.cliente.id).toBe(idPublicoSala(segredoA));
    // A lista da sala só tem ids públicos.
    expect(JSON.stringify(b.body.sala)).not.toContain(segredoA);

    const desafio = await request(app)
      .post('/api/sala/desafiar')
      .send({ deId: segredoA, paraId: idPublicoSala(segredoB) });
    expect(desafio.status).toBe(200);
    expect(JSON.stringify(desafio.body)).not.toContain(segredoB);

    const aceite = await request(app)
      .post('/api/sala/responder')
      .send({ clienteId: segredoB, desafioId: desafio.body.desafio.id, aceitar: true });
    expect(aceite.status).toBe(200);
    const partida = aceite.body.partida;
    expect([partida.brancasId, partida.pretasId].sort()).toEqual([idPublicoSala(segredoA), idPublicoSala(segredoB)].sort());

    // Quem só sabe o id público das brancas não joga por elas.
    const ataque = await request(app)
      .post(`/api/sala/partida/${partida.id}/jogada`)
      .send({ clienteId: partida.brancasId, de: 'e2', para: 'e4' });
    expect(ataque.status).not.toBe(200);

    // O dono, com o segredo, joga normalmente.
    const segredoBrancas = partida.brancasId === idPublicoSala(segredoA) ? segredoA : segredoB;
    const lance = await request(app)
      .post(`/api/sala/partida/${partida.id}/jogada`)
      .send({ clienteId: segredoBrancas, de: 'e2', para: 'e4' });
    expect(lance.status).toBe(200);

    // Credencial pelo cabeçalho dá acesso de jogador; sem ela, partida privada é recusada.
    const comCabecalho = await request(app).get(`/api/sala/partida/${partida.id}`).set('x-cliente-sala', segredoA);
    expect(comCabecalho.status).toBe(200);
    const semCabecalho = await request(app).get(`/api/sala/partida/${partida.id}`);
    expect(semCabecalho.status).not.toBe(200);

    await request(app).post(`/api/sala/partida/${partida.id}/abandonar`).send({ clienteId: segredoA });
    await request(app).post('/api/sala/sair').send({ clienteId: segredoA });
    await request(app).post('/api/sala/sair').send({ clienteId: segredoB });
  });
});

describe('4. Limite de pedidos por IP', () => {
  it('passa do máximo e recebe 429 com Retry-After; isentos não contam', async () => {
    const mini = express();
    mini.use(limitarPorIp({ maximo: 2, isentar: (req) => req.header('x-isento') === '1' }));
    mini.get('/', (_req, res) => res.json({ ok: true }));
    expect((await request(mini).get('/')).status).toBe(200);
    expect((await request(mini).get('/')).status).toBe(200);
    const terceiro = await request(mini).get('/');
    expect(terceiro.status).toBe(429);
    expect(Number(terceiro.headers['retry-after'])).toBeGreaterThan(0);
    expect((await request(mini).get('/').set('x-isento', '1')).status).toBe(200);
  });
});

describe('5. Leela remota fora do ar não pendura o /saude', () => {
  let mudo: Server | null = null;
  const urlAntiga = process.env.LC0_REMOTO_URL;
  afterEach(async () => {
    if (urlAntiga === undefined) delete process.env.LC0_REMOTO_URL;
    else process.env.LC0_REMOTO_URL = urlAntiga;
    await new Promise<void>((ok) => (mudo ? mudo.close(() => ok()) : ok()));
    mudo?.closeAllConnections?.();
  });

  it('worker que aceita a conexão e nunca responde vira indisponível em ~3 s', async () => {
    // Servidor que segura o pedido para sempre (como um túnel caído no meio).
    mudo = createServer(() => undefined);
    await new Promise<void>((ok) => mudo!.listen(0, '127.0.0.1', () => ok()));
    const porta = (mudo.address() as AddressInfo).port;
    process.env.LC0_REMOTO_URL = `http://127.0.0.1:${porta}`;
    const t0 = Date.now();
    const status = await statusLc0Async();
    const ms = Date.now() - t0;
    expect(status.disponivel).toBe(false);
    expect(status.motivo).toMatch(/não respondeu/);
    expect(ms).toBeLessThan(5_000);
  }, 10_000);
});
