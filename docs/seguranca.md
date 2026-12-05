# Segurança

## Chaves

- Não são salvas em `localStorage`, `sessionStorage` ou `IndexedDB`.
- Não entram em URLs.
- Não são devolvidas pelas APIs.
- Não são incorporadas ao build.
- São cifradas com AES-256-GCM.
- O arquivo de chave mestra e o banco cifrado ficam em `.dados-locais`, ignorado pelo Git.

## Administração

A administração aceita só pedidos feitos neste computador: socket loopback, sem cabeçalho de proxy (`X-Forwarded-For`, `X-Real-IP`, `Forwarded`) e com `Host` local, o que barra DNS rebinding. Com `TOKEN_ADMINISTRATIVO` definido, o token é exigido sempre, inclusive no próprio computador, e a comparação é em tempo constante. Acesso remoto sem token é recusado mesmo com `ADMINISTRACAO_REMOTA=true`. Atrás de nginx, defina o token. `/api/benchmark/rodar` remoto exige `BENCHMARK_REMOTO=true` e o mesmo token.

## Endpoints personalizados

- HTTPS obrigatório para destinos remotos.
- HTTP permitido em loopback.
- Bloqueio de metadata de nuvem.
- Bloqueio de redes privadas resolvidas por DNS.
- Validação depois de redirects.
- Limite de redirects.
- Timeout.
- Limite de corpo.
- Apenas cabeçalhos de autenticação conhecidos.

## Modelos

- A lista legal é calculada no servidor.
- O ID público não contém o ID real do modelo.
- Somente itens liberados podem ser chamados.
- O cliente revalida a resposta.

## Motor, sala e limites

- Todo FEN que chega a `/api/motor/*`, `/api/jogo/*` e ao worker da Leela passa por `chess.js` e só aceita ASCII visível. Antes do stdin do motor, `linhaUci` recusa qualquer comando com quebra de linha (`server/fen.ts`).
- Na sala, o id guardado no navegador é a credencial e nunca é devolvido a outros. Jogadores e espectadores só veem `idPublicoSala(segredo)`. A credencial vai no corpo ou no cabeçalho `x-cliente-sala`, nunca na URL.
- `/api/motor/jogada`, `/api/motor/analisar` e `/api/jogo/modelo/jogada` têm limite por IP e por minuto (`LIMITE_*` no `.env`). Atrás de nginx, ligue `CONFIAR_PROXY=true`. A fila do Stockfish recusa com 503 acima de `STOCKFISH_FILA_MAXIMA`.
- O `/saude` da Leela remota tem prazo de 3 s e cache de 5 s. A jogada remota tem prazo de 100 s.
