# Segurança

## Chaves

- Não são salvas em `localStorage`, `sessionStorage` ou `IndexedDB`.
- Não entram em URLs.
- Não são devolvidas pelas APIs.
- Não são incorporadas ao build.
- São cifradas com AES-256-GCM.
- O arquivo de chave mestra e o banco cifrado ficam em `.dados-locais`, ignorado pelo Git.

## Administração

A administração aceita loopback por padrão. Acesso remoto só é aceito quando `ADMINISTRACAO_REMOTA=true` e o cabeçalho administrativo contém o token definido no ambiente.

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
