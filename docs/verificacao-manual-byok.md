# Verificação manual do BYOK (roteiro do dono)

Este roteiro precisa de **chaves reais**, por isso quem faz é o dono do servidor, antes de abrir o PR. Os testes automáticos (`npm run verificar`) cobrem o resto.

Como usar: siga na ordem, escreva o que viu no espaço **Resultado** de cada item e cole o resultado no PR. Use chaves com teto de gasto baixo.

## Parte 1: os 6 passos

1. `npm run build && npm start`, abrir `http://127.0.0.1:3000`: o cartão "Conecte uma IA" aparece.

   Resultado: OK em 2026-12-05 (Playwright headless, servidor isolado na porta 3311, sem `.env`): o cartão aparece com o botão "Conectar IA" e o modo "Contra a IA" fica escondido.

2. Conectar com OpenRouter, teto de US$ 1: volta conectado e os modelos aparecem com preço. Anotar se o callback em `127.0.0.1` funcionou.

   Resultado: Pendente: precisa de chave real ou do login do dono.

3. Jogar 3 lances contra um modelo sugerido e confirmar que o lance veio do modelo, não do Stockfish (sem aviso de alternativa).

   Resultado: Encanamento OK em 2026-12-05 com um modelo falso OpenAI-compatível em `127.0.0.1:8085`, conectado como llama.cpp local: 3 lances (c7c5, c5d4, e7e5 na 1ª rodada) com status 200, sem `motivoAlternativa`, e o log do modelo falso registrou os 3 pedidos. Com modelo sugerido de verdade: Pendente: precisa de chave real ou do login do dono.

4. Desconectar: o modelo some da lista e o cartão volta.

   Resultado: OK em 2026-12-05: o botão pede confirmação ("Desconectar llama.cpp local? A chave é apagada deste servidor…"), `/api/jogo/modelos` fica vazio, o cartão volta e o modo "Contra a IA" some.

5. Colar uma chave errada da OpenAI: aparece "chave recusada" e nada é gravado.

   Resultado: OK em 2026-12-05 com uma chave inventada: a tela mostra "Chave recusada por OpenAI. Confira se copiou a chave inteira e tente de novo.", o campo é limpo, a OpenAI não aparece como conectada e a lista de provedores não traz a chave. Trocar de provedor também apaga a chave colada. O navegador registra um 401 no console: é a resposta de propósito do servidor para chave recusada.

6. Google Gemini: colar uma chave real e jogar 1 lance pelo endpoint OpenAI-compatível. Se falhar, esconder `google` do assistente (deixar só na administração) e anotar o erro no PR.

   Resultado: Pendente: precisa de chave real ou do login do dono.

## Parte 2: itens que as revisões deixaram em aberto

### 7. Links "Onde pegar a chave"

Na aba **Colar chave**, escolha cada provedor, abra o link "Onde pegar a chave" e confirme que é a página de criar a chave de API (endereços em `src/lib/provedoresConectaveis.ts`).

- OpenAI, `https://platform.openai.com/api-keys`. Resultado: responde 200 em 2026-12-05 (pede login antes de mostrar as chaves).
- Google Gemini, `https://aistudio.google.com/apikey`. Resultado: em 2026-12-05 manda para o login do Google com `continue=https://aistudio.google.com/apikey`, ou seja, volta à página de chaves depois do login.
- OpenCode (Zen e Go usam o mesmo), `https://opencode.ai/auth`. Resultado: em 2026-12-05 redireciona para `https://opencode.ai/console/login`; a página das chaves só aparece depois do login.

### 8. OpenRouter com chave válida

Conecte a OpenRouter com uma chave válida e confirme que `GET https://openrouter.ai/api/v1/key` responde 200 e que a conexão fica gravada (aparece em **Conectados**, com a chave mascarada, e continua lá depois de recarregar a página). O servidor faz essa chamada para provar a chave, porque a lista de modelos da OpenRouter responde 200 até sem chave.

Resultado: Pendente: precisa de chave real ou do login do dono.

### 9. Modelos de raciocínio e o teto de tokens de saída

Jogue alguns lances com cada modelo de raciocínio abaixo. O pedido limita a saída (`limiteSaidaPara` em `server/providers.ts`): 1024 tokens na maioria, 2048 ou 4096 no StepFun e 25000 nos modelos GPT-6 da OpenAI que não aceitam `reasoning_effort: none` (`gpt-6-astra`, `gpt-6.1-sol`, `gpt-6.2-sol`, `gpt-6.2-astra` e qualquer outro `gpt-6*` fora de `gpt-6-luna`, `gpt-6-sol` e `gpt-6.1-terra`), que vão com `reasoning_effort: low`. Os tokens de raciocínio podem contar nesse limite. Anote se a resposta é cortada: o lance volta vazio ou inválido e o Stockfish entra no lugar.

- `gpt-6.2-sol`. Resultado: Pendente: precisa de chave real ou do login do dono.
- `gpt-6.2-sol`, gasto de raciocínio: num lance, anote `usage.completion_tokens_details.reasoning_tokens` e `usage.completion_tokens` da resposta. A estimativa de custo desses modelos mostra só o teto ("até US$ X") porque esse número ainda não foi medido. Resultado (reasoning_tokens / completion_tokens): ______ / ______ (Pendente: precisa de chave real ou do login do dono.)
- `gemini-*` (qual modelo: ______). Resultado: Pendente: precisa de chave real ou do login do dono.
- `MiniMax-M4`. Resultado: Pendente: precisa de chave real ou do login do dono.
- `step-5` (confira o id exato na lista). Resultado: Pendente: precisa de chave real ou do login do dono.

### 10. Callback da OpenRouter em `127.0.0.1`

Confirme se a OpenRouter aceita a volta em `127.0.0.1` (passo 2). Se não aceitar, abra o link de `localhost` que aparece na nota da aba OpenRouter, conecte por lá e confirme que funciona. Lembre que contas e partidas salvas no navegador ficam separadas por endereço (`127.0.0.1` e `localhost` não compartilham dados).

Resultado do callback em `127.0.0.1`: inconclusivo sem login. Em 2026-12-05, `https://openrouter.ai/auth` com volta em `127.0.0.1:3311`, em `localhost:3311` e num endereço inventado leva à mesma tela de cadastro, sem recusar nenhum antes do login. A documentação da OpenRouter (`https://openrouter.ai/docs/guides/overview/auth/oauth`, seção "Localhost Apps") só fala em "Localhost callbacks are supported on any port", sem citar `127.0.0.1`. Pendente: precisa de chave real ou do login do dono.

Resultado do link `localhost` (só se o anterior falhar):

### 11. Sugeridos da Anthropic antes de publicar

Confirme na página de descontinuações da Anthropic (`https://platform.claude.com/docs/en/about-claude/model-deprecations`) que os sugeridos para a Anthropic (`claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-4-8`, `claude-sonnet-4-6`, em `server/conectar.ts`) continuam ativos. Em 2026-12-05 os quatro estavam Active. `claude-haiku-4-5-20251001` saiu da lista na Tarefa 9.

Resultado (estado e data da sua conferência): os quatro Active em 2026-12-05, sem data de aposentadoria marcada ("Not sooner than"): `claude-haiku-5-5` até 7/10/2027, `claude-sonnet-5-5` até 28/9/2027, `claude-opus-4-8` até 28/5/2027, `claude-sonnet-4-6` até 17/2/2027.

### 12. Se o Gemini falhar no passo 6

Só faça se o passo 6 falhar:

- Esconda `google` da lista do assistente e deixe o provedor só na administração. A lista da tela vem de `PROVEDORES_CONECTAVEIS` (`src/lib/provedoresConectaveis.ts`), que o servidor e os testes (`tests/conectar.test.ts`, `tests/sugeridos.test.ts`) também usam; mexa na lista da tela (`src/components/conectar/AbaColarChave.tsx`) ou ajuste esses testes.
- Atualize `README.md` (a lista de provedores do assistente, na seção "Conectar uma IA") e `docs/provedores.md` (a tabela "Lista do assistente"), que hoje listam o Gemini como disponível.
- Anote o erro no PR.

Resultado (feito ou não, e o erro visto): não feito; depende do passo 6.

### 13. Lances vindos do modelo, por família

Jogue 3 lances com cada modelo abaixo. Em cada um, confirme que o lance veio do modelo, não do Stockfish (sem aviso de alternativa). Se aparecer o aviso, anote o erro.

Pela OpenRouter (nesta rota os modelos da Anthropic ainda recebem `temperature` e o teto de 1024 tokens):

- `anthropic/claude-haiku-5.5`. O lance veio do modelo, não do Stockfish (sem aviso de alternativa)? Resultado: Pendente: precisa de chave real ou do login do dono.
- `anthropic/claude-sonnet-5.5`. O lance veio do modelo, não do Stockfish (sem aviso de alternativa)? Resultado: Pendente: precisa de chave real ou do login do dono.
- `openai/gpt-6.2-sol`. O lance veio do modelo, não do Stockfish (sem aviso de alternativa)? Resultado: Pendente: precisa de chave real ou do login do dono.

Direto na Anthropic, com chave colada (testa `thinking` em `disabled` no Haiku e em `between_tools` no Sonnet, com `anthropic-version: 2023-06-01`):

- `claude-haiku-5-5`. O lance veio do modelo, não do Stockfish (sem aviso de alternativa)? Resultado: Pendente: precisa de chave real ou do login do dono.
- `claude-sonnet-5-5`. O lance veio do modelo, não do Stockfish (sem aviso de alternativa)? Resultado: Pendente: precisa de chave real ou do login do dono.
