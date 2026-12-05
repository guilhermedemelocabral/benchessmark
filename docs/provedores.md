# Provedores

## Três caminhos de configuração

1. **Assistente `/conectar`**: OpenRouter por OAuth (PKCE) ou chave colada, a partir da lista fechada abaixo. O servidor confere a chave antes de gravar e, na primeira conexão de um provedor, libera os modelos sugeridos (`server/conectar.ts`). O mesmo catálogo serve o servidor e a tela (`src/lib/provedoresConectaveis.ts`).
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
