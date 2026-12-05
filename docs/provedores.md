# Provedores

## Três caminhos de configuração

1. **Assistente `/conectar`**: OpenRouter por OAuth (PKCE), chave colada a partir da lista fechada abaixo, ou endpoint próprio (veja "Endpoint próprio"). O servidor confere a chave antes de gravar e, na primeira conexão de um provedor, libera os modelos sugeridos (`server/conectar.ts`). O mesmo catálogo serve o servidor e a tela (`src/lib/provedoresConectaveis.ts`).
2. **Administração `/administracao`**: qualquer preset ou provedor personalizado, com endereço, autenticação e protocolo por modelo.
3. **`.env`**: `*_API_KEY` e `*_BASE_URL` de MiniMax, StepFun, OpenCode e llama.cpp. Só valem na primeira execução, antes de existir `.dados-locais/configuracao.enc`.

## Lista do assistente

| Provedor | Endereço-base | Autenticação |
|---|---|---|
| OpenRouter | `https://openrouter.ai/api/v1` | bearer |
| OpenAI | `https://api.openai.com/v1` | bearer |
| Anthropic | `https://api.anthropic.com` | `x-api-key` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | bearer |
| MiniMax (OpenAI e Anthropic), StepFun, OpenCode Zen e Go | como nos presets abaixo | como nos presets |
| llama.cpp local | `http://127.0.0.1:8085/v1`, editável só para loopback | nenhuma ou bearer |

Chave colada não tem teto de gasto no Xeque Régio: crie no provedor uma chave com limite. Na OpenRouter pelo assistente, o teto (padrão US$ 5) e a validade (padrão sem validade) vão no pedido de autorização.

## Endpoint próprio

A aba **Endpoint próprio** do assistente cria um provedor `personalizado` a partir só do endereço base e da chave (`server/endpointProprio.ts`):

1. GET em `{base}/models` e depois em `{base}/v1/models` (com a base terminando em `/v1`, os dois dão no mesmo endereço e vai um GET só).
2. Com chave, cada endereço é tentado com `Authorization: Bearer` e depois com `x-api-key` mais `anthropic-version: 2023-06-01`; sem chave, sem autenticação.
3. A primeira resposta com modelos decide. `has_more`, `first_id` ou itens com `type: "model"` indicam o formato Anthropic (geração em `/v1/messages`); o resto é OpenAI (`/chat/completions`). Lista Anthropic com mais páginas é pedida de novo com `limit=1000`.
4. Ao conectar, o servidor refaz a descoberta, grava os modelos marcados (o primeiro vira o padrão) e reaproveita o registro se o endereço base já existir.

Só o tipo `personalizado` aceita `http` fora deste computador e IP de rede privada. Continuam bloqueados `169.254.0.0/16`, `fe80::/10`, `0.0.0.0`, `::`, `fd00:ec2::254` e `metadata.google.internal`, também como IPv4 mapeado em IPv6. Os modelos do endpoint próprio usam os parâmetros padrão (temperatura e teto de 1024 tokens) e ficam com preço desconhecido.

## Descoberta

A administração salva a conexão e consulta o caminho configurado. Respostas nos formatos abaixo são normalizadas:

- array direto;
- `{ data: [...] }`;
- `{ models: [...] }`;
- `{ items: [...] }`.

São reconhecidos `id`, `name`, `display_name` e `model`.

## Presets

| Provedor | Endereço-base | Modelos | Geração |
|---|---|---|---|
| MiniMax OpenAI | `https://api.minimax.io/v1` | `/models` | `/chat/completions` |
| MiniMax Anthropic | `https://api.minimax.io/anthropic` | `/v1/models` | `/v1/messages` |
| StepFun Step Plan | `https://api.stepfun.ai/step_plan/v1` | `/models` | `/chat/completions` |
| OpenCode Zen | `https://opencode.ai/zen/v1` | `/models` | por protocolo |
| OpenCode Go | `https://opencode.ai/zen/go/v1` | `/models` | por protocolo |
| llama.cpp | `http://127.0.0.1:8085/v1` | `/models` | `/chat/completions` |

## Escopo

Um modelo pode ficar:

- liberado para partidas;
- somente na administração;
- indisponível porque o provedor está desativado ou sem credencial.

A rota pública recalcula o escopo no servidor. Manipular a requisição do navegador não permite usar um modelo oculto.
