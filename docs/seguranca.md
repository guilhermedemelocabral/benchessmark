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

## Servidor hospedado atrás de nginx

**Num servidor hospedado, `TOKEN_ADMINISTRATIVO` é obrigatório.** Defina-o no `.env` antes de abrir a porta ao público.

O servidor decide quem é "local" pelo socket (127.0.0.1), pelo `Host` e pela ausência de cabeçalhos de proxy. Por padrão, o nginx envia `Host $proxy_host` (o endereço do `proxy_pass`, por exemplo `127.0.0.1:3000`) e não envia `X-Forwarded-For`. Com a configuração mínima, então, todo visitante parece estar neste computador: sem token, qualquer um abre `/conectar` e a administração, conecta e desconecta chaves, e ninguém cai no limite `LIMITE_JOGADAS_MODELO_MINUTO`.

Use este bloco completo no nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

E no `.env`:

```dotenv
TOKEN_ADMINISTRATIVO=cole-aqui-o-valor-gerado
CONFIAR_PROXY=true
```

Gere um token aleatório em vez de inventar um. Por exemplo, `openssl rand -hex 32` (Linux, macOS ou Git Bash) ou
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` em qualquer sistema com Node. Nunca use o texto do exemplo.

- `Host $host` e `X-Forwarded-For` fazem o servidor reconhecer o visitante como externo. Mesmo assim, o token é a proteção que não depende do proxy: com ele, a administração e `/conectar` pedem o token sempre.
- `X-Forwarded-For` com `CONFIAR_PROXY=true` dá o IP real ao limite por minuto.
- `X-Forwarded-Proto` diz ao servidor que o acesso é https (necessário para a OpenRouter, abaixo).
- Ao iniciar com `CONFIAR_PROXY=true` e sem `TOKEN_ADMINISTRATIVO`, o servidor escreve um aviso no terminal.

## Assistente `/conectar` e visitantes

- O portão segue `protegerAdministracao`: no próprio computador e sem `TOKEN_ADMINISTRATIVO`, entra direto; com token definido, a tela pede o token e o confere com `GET /api/administracao/provedores` antes de guardá-lo na `sessionStorage` da aba; de outro computador e sem token, mostra só o passo a passo do `.env`, sem campo de chave.
- A chave colada vai só no corpo do `POST /api/administracao/conectar`, num campo de senha que a tela esvazia ao enviar. Nunca entra em URL, `localStorage` nem HTML.
- OpenRouter (OAuth PKCE): o `code_verifier` fica só na `sessionStorage` da aba; a URL leva só o desafio. Na volta, a tela confere o `state`, apaga `code` e `state` da barra e o verifier da aba, e só então pede a troca ao servidor. A chave nasce no servidor e não passa pelo navegador.
- **Visitantes usam a IA do dono, com limite.** Num servidor hospedado, quem abre o site joga contra os modelos liberados usando a chave do dono, até `LIMITE_JOGADAS_MODELO_MINUTO` jogadas por minuto por endereço (padrão 30). A tela avisa isso ao dono. O Benchessmark e as séries continuam só para o dono. Na OpenRouter, o teto em dólar da chave é a proteção principal; chave colada não tem teto aqui, então crie no provedor uma chave com limite.
- **https atrás de nginx.** A conexão pela OpenRouter só aparece num servidor hospedado quando o acesso é https. Atrás de um proxy reverso, o servidor só enxerga https quando o proxy envia `X-Forwarded-Proto` (no nginx: `proxy_set_header X-Forwarded-Proto $scheme;`) e o `.env` tem `CONFIAR_PROXY=true`. O servidor só confia em proxy no mesmo computador (`trust proxy` em `loopback`). Sem os dois, a tela esconde a OpenRouter e oferece só "Colar chave".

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
