# Leela remota (VPS CPU + GPU via Tailscale)

A VPS só tem CPU. A Leela (Lc0 + rede BT4) roda **nesta máquina com GPU** e o app na VPS fala com ela pelo **IP Tailscale**.

## Arquitetura

```
[Browser] → [VPS: app Xadrez + Stockfish CPU]
                    │
                    │  LC0_REMOTO_URL=http://100.x.x.x:3010
                    ▼
            [PC GPU / Tailscale]
            npm run lc0:worker  →  Lc0 + CUDA + BT4
```

## 1. Nesta máquina (GPU)

1. Tailscale ligado (IP atual: confira com `tailscale ip -4`).
2. Duplo clique em `INICIAR_LEELA_WORKER.bat` **ou**:

```bat
set LC0_WORKER=1
set LC0_WORKER_HOST=0.0.0.0
set LC0_WORKER_PORT=3010
npm run lc0:worker
```

3. Teste local:

```bat
curl http://127.0.0.1:3010/saude
```

4. Deixe a janela aberta.

Opcional — token compartilhado:

```bat
set LC0_WORKER_TOKEN=uma-senha-forte
```

## 2. Na VPS (só CPU)

No `.env` da VPS:

```env
# App público (exemplo)
APP_HOST=0.0.0.0
PORT=3000

# Leela no PC de casa (Tailscale)
LC0_REMOTO_URL=http://100.x.x.x:3010
# Se o worker tiver token:
# LC0_REMOTO_TOKEN=uma-senha-forte

# Não precisa de lc0.exe nem redes na VPS
# LC0_ATIVO=true  (default)
```

Suba o app normalmente (`npm run start` ou seu processo).

Stockfish continua **na VPS** (CPU). Leela só via worker.

## 3. Conferir

Na VPS:

```bash
curl -s http://127.0.0.1:3000/api/saude | jq .lc0
```

Esperado:

- `origem: "remoto"`
- `disponivel: true`
- `remotoUrl: "http://100.x.x.x:3010"`

## Firewall

- Tailscale já isola a rede 100.x — em geral **não** precisa abrir porta na internet.
- Não exponha o worker `3010` na WAN sem token.

## Desenvolvimento local (tudo neste PC)

**Sem** `LC0_REMOTO_URL` no `.env` → Lc0 local como antes.

Para simular VPS + worker em duas janelas:

```bat
REM janela 1 — worker
npm run lc0:worker

REM janela 2 — app
set LC0_REMOTO_URL=http://127.0.0.1:3010
npm run dev
```
