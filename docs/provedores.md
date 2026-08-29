# Provedores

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
