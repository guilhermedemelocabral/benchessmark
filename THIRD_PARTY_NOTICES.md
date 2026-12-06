# Avisos de terceiros

O código deste projeto está sob a GPL-3.0-or-later (ver `LICENSE`). Estas são as dependências e seus avisos:

- React — licença MIT.
- React DOM — licença MIT.
- Vite — licença MIT.
- chess.js — licença BSD-2-Clause.
- Express — licença MIT.
- Zod — licença MIT.
- Vitest — licença MIT.
- Playwright — licença Apache-2.0.
- **Stockfish / Stockfish.js 18** — licença **GPLv3**.
  - Upstream: https://github.com/official-stockfish/Stockfish
  - Porta WASM: https://github.com/nmrugg/stockfish.js (Chess.com, LLC)
  - Binários servidos em `public/stockfish/` (builds multi-thread, single-thread e lite).
  - O código-fonte correspondente está disponível nos repositórios acima e via o script `scripts/copiar-stockfish.mjs`.
- **Leela Chess Zero (lc0)** — licença **GPLv3**.
  - https://github.com/LeelaChessZero/lc0
  - Binário local em `motores/lc0/` (instalado por `npm run lc0:instalar`).
- **Redes neurais Lc0** (ex. BT3) — licenças do projeto LCZero / contribuidores; arquivos em `motores/redes/`.

As peças, o símbolo, a identidade e os sons sintetizados deste projeto foram criados para o Xeque Régio e não dependem de um pacote visual externo.
