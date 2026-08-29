# Plano: Lc0 (Leela Chess Zero) com GPU — RTX 5090

Documento de desenho. **Não implementado ainda.** O modo atual usa Stockfish 18 no navegador; este plano descreve um segundo motor opcional no servidor, aproveitando a RTX 5090.

## Objetivo

- Oferecer **Lc0 em força plena** como adversário (e, opcionalmente, análise).
- Rodar na **GPU local** (CUDA na 5090), não no browser.
- Manter Stockfish como padrão e fallback (offline, sem GPU, falha do processo).

## Por que no servidor (e não no WASM)

| | Stockfish (hoje) | Lc0 (proposto) |
|---|---|---|
| Onde roda | Browser (WASM) | Processo nativo no Node |
| Hardware | CPU | **GPU CUDA** (5090) |
| Porta web madura | Sim | Experimental / não productionizada |
| Rede neural | Embutida no WASM | Arquivo `.pb.gz` / ONNX grande (~100 MB–1 GB+) |

A 5090 só entra no jogo se o binário `lc0` rodar **na máquina** com backend CUDA.

## Arquitetura proposta

```
[Browser Partida]
      │  POST /api/jogo/motor/jogada
      │  { motor: "lc0"|"stockfish", fen, nivel, … }
      ▼
[Express server/index.ts]
      │
      ├─ motor === "stockfish"  →  (opcional) SF nativo ou devolve “use cliente”
      │
      └─ motor === "lc0"
            │
            ▼
      [server/lc0.ts]  fila UCI
            │  spawn único de lc0.exe
            │  setoption Threads / MiniBatchSize / …
            │  position fen … / go movetime|nodes
            ▼
      lc0.exe  ──CUDA──►  RTX 5090
            │
            ▼
      bestmove e2e4
```

### Princípios

1. **Um processo Lc0 reutilizado** (pool de 1): carregar a rede na GPU é caro; não spawnar a cada lance.
2. **Fila serial de `go`**: um cálculo por vez (ou MultiPV depois, se quiser análise).
3. **Health-check** em `/api/jogo/motores`: `{ stockfish: true, lc0: { disponivel, backend, rede, gpu } }`.
4. **Se Lc0 cair**, o cliente cai no Stockfish local (já existe).
5. **Sem expor shell**: só FEN validada + UCI; nunca comandos livres do browser.

## Pré-requisitos na máquina (Windows + 5090)

1. **Driver NVIDIA** atual + CUDA runtime compatível com o build do lc0.
2. Binário **lc0** Windows com backend **cuda-auto** ou **cudnn**  
   - Releases: https://github.com/LeelaChessZero/lc0/releases  
3. **Rede neural** forte (ex. BT4 / T1 / redes recentes do catálogo lczero) em pasta local, ex.:  
   `motores/lc0/redes/rede.pb.gz`
4. Variáveis de ambiente (exemplo):

```env
LC0_CAMINHO=D:\motores\lc0\lc0.exe
LC0_REDES=D:\motores\lc0\redes\melhor.pb.gz
LC0_BACKEND=cuda-auto
LC0_ATIVO=true
```

5. RAM da GPU: redes grandes + batch cabem folgado numa 5090; ainda assim fixar `NNCacheSize` e batch razoáveis.

## Mudanças de código (fases)

### Fase A — Infra local (manual, 30–60 min)

- [ ] Baixar lc0 Windows CUDA.
- [ ] Baixar 1 rede “strong” do catálogo.
- [ ] Testar no terminal:

```text
lc0.exe
uci
setoption name WeightsFile value caminho\rede.pb.gz
setoption name Backend value cuda-auto
isready
position startpos
go movetime 3000
```

- [ ] Confirmar `bestmove` e uso da GPU (Task Manager / `nvidia-smi`).

### Fase B — Adaptador UCI no servidor

Arquivos novos:

- `server/lc0.ts` — spawn, UCI, fila, timeout, `escolherJogadaLc0(fen, opts)`.
- `server/motores.ts` — registro Stockfish-nativo (futuro) + Lc0 + status.

Comportamento:

- `spawn(LC0_CAMINHO, [])` com `stdio: pipe`.
- Handshake: `uci` → `uciok` → `setoption WeightsFile` → `isready`.
- Por pedido: `position fen …` → `go movetime N` → parse `bestmove`.
- Timeout (ex. 60 s) → `stop` → erro controlado.
- Shutdown graceful no `SIGTERM` do Node.

### Fase C — API HTTP

| Rota | Função |
|---|---|
| `GET /api/jogo/motores` | Lista motores disponíveis (público de partida) |
| `POST /api/jogo/motor/jogada` | `{ motor, fen, movetime?, nodes?, idPartida, idPosicao }` → `{ jogada }` |

Validação (reutilizar espírito do modelo LLM):

- FEN com `chess.js` no servidor.
- Jogada legal na posição.
- Rate limit simples (local-first; 5090 não é VPS compartilhado, mas evita spam).

### Fase D — Cliente (UI)

- Em **Preparar partida** (modo computador): seletor **Motor**  
  - Stockfish 18 (navegador) — padrão  
  - Leela (GPU local) — só se `lc0.disponivel`
- Níveis Lc0 (proposta):

| Nível | Controle |
|---|---|
| Rápido | `movetime` 500–1000 ms |
| Padrão | 2000–3000 ms |
| Forte | 5000–8000 ms |
| **Destruidor** | 10000–15000 ms ou `nodes` alto |

- `Partida.tsx`: se motor = lc0 → `fetch /api/jogo/motor/jogada`; senão → Stockfish WASM atual.
- Texto de status: “A Leela está calculando na GPU…”.

### Fase E — Empacotamento Windows

- Script `scripts/verificar-lc0.mjs` (detecta exe, rede, `nvidia-smi`).
- Doc em README: seção “Motor Leela (opcional, GPU)”.
- **Não** commitar binário nem rede no git (gitignore `motores/`).
- GPL: Lc0 e redes têm licenças próprias — citar em `THIRD_PARTY_NOTICES.md`.

## Riscos e mitigações

| Risco | Mitigação |
|---|---|
| Rede / backend errado → crash | Health-check na subida; desativa botão Leela |
| 5090 ocupada por outro app | Timeout + mensagem clara |
| Processo zumbi | `stop` + kill no shutdown; um único child |
| Latência de carga da rede | Processo longo + warm-up `go movetime 100` no boot |
| Segurança (UCI injection) | Só FEN + enums; sanitizar caracteres |
| SF no browser vs Lc0 no server | UX deixa claro “requer este PC ligado e GPU” |

## Força esperada (pai perde)

Com **Lc0 + rede recente + 5090 + 5–15 s/lance**, a força fica no mesmo universo super-humano do Stockfish 18 força máxima. Diferença prática para um humano: **zero**. Diferença de estilo: Lc0 às vezes “parece mais posicional / cruel de outra forma”.

Ordem recomendada para humilhar com estilo:

1. **Já feito:** Stockfish Força máxima (8 s, Hash 1 GB, até 24 threads).
2. **Depois:** Lc0 Destruidor na 5090 (este plano).
3. Opcional: partida “motor vs motor” SF×Lc0 só para show.

## Estimativa de esforço

| Fase | Esforço |
|---|---|
| A (instalar/testar) | 30–60 min |
| B + C (servidor UCI + API) | 0,5–1 dia |
| D (UI) | meio dia |
| E (docs/scripts) | 1–2 h |
| **Total** | ~1–2 dias de implementação focada |

## Critérios de pronto (definição de done)

- [ ] `GET /api/jogo/motores` reporta `lc0.disponivel: true` com 5090 + rede ok.
- [ ] Partida completa contra Lc0 no browser, lances legais validados.
- [ ] Matar o processo Node encerra o `lc0.exe`.
- [ ] Sem GPU / sem binário: UI esconde ou desabilita Leela; Stockfish continua.
- [ ] Testes: mock do processo UCI no servidor + 1 teste de integração opcional.

## Fora de escopo (v1)

- Treinar rede própria.
- Multi-GPU / cluster.
- Lc0 dentro do service worker.
- Matchmaking online com GPU na nuvem.

## Próximo passo quando for implementar

1. Rodar Fase A neste note e colar o output de `go movetime 3000` + `nvidia-smi`.
2. Implementar `server/lc0.ts` + rota de health.
3. Só então ligar o seletor na UI.

---

## Status

**Implementado** no Xeque Régio: Lc0 local, duelos motor×motor / modelo×modelo, benchmark assistido e headless (`npm run benchmark`).
