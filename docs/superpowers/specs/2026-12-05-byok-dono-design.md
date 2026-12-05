# BYOK do dono — design (v1)

Data: 2026-12-05. Branch de partida: `fix/seguranca-5-itens` (commit `1f343ae`).

## Intenção

O Xeque Régio vai virar código aberto. Cada pessoa baixa e roda o próprio servidor, no PC (`localhost`) ou numa hospedagem dela. Ela usa a **própria chave de API** para jogar contra modelos de linguagem e medir modelos no Benchessmark. Xadrez existe em todo canto; xadrez em que você traz a sua chave para jogar contra IA ou fazer benchmark de IA é o diferencial.

Hoje a chave só entra pela página `/administracao`. Ela foi feita como "portal interno": presets fixos, campos técnicos (endereço-base, caminho de modelos, caminho de geração, protocolo) e o texto "não são feature pública". Quem baixa o projeto não sabe por onde começar.

## Objetivos

1. Na primeira abertura sem nenhum modelo utilizável, o app leva o dono direto a uma tela "Conectar IA".
2. Dois jeitos de conectar:
   - **Conectar com OpenRouter** (OAuth PKCE): um clique, sem copiar chave. Dá acesso a centenas de modelos com uma conta só.
   - **Colar chave** de uma lista fechada de provedores.
3. Depois de conectar, os modelos aparecem já liberados para partidas (com um padrão escolhido), sem passos manuais.
4. Cada modelo mostra preço por milhão de tokens e uma estimativa de custo por partida.
5. O dono consegue desconectar (apagar a chave) num clique.
6. Em servidor hospedado (fora de `localhost`), nenhuma chave é aceita antes de existir `TOKEN_ADMINISTRATIVO`.

## Não objetivos (v1)

- Visitantes trazendo a **própria** chave. Fica para a fase 2, ligada por opção no `.env`, com a chave só na memória da sessão (decisão já tomada).
- Contas de usuário no servidor.
- Trocar a camada de provedores (`server/providers.ts`) por uma biblioteca como o Vercel AI SDK. Os 4 protocolos atuais (`openai-chat`, `openai-responses`, `anthropic`, `google`) já cobrem o necessário.
- Mexer no motor de decisão do modelo (prompt, candidatos, controle de qualidade).
- Escolher a licença do projeto (decisão do dono, ver Restrições).

## Antiobjetivos (seria fracasso mesmo funcionando)

- A chave aparecer em log, na URL, no `localStorage`, no HTML ou em resposta de API.
- O assistente aceitar chave num servidor público sem senha de administração.
- O assistente esconder ou quebrar a administração avançada que já existe (endereço livre, llama.cpp, campos técnicos).
- O dono gastar sem saber: rodar Benchessmark sem ver a estimativa de custo antes.

## Restrições

- **Onde a chave fica:** cifrada no disco do próprio dono, pelo `server/store.ts` que já existe (AES-256-GCM, `.dados-locais/configuracao.enc`). No servidor dele isso é o comportamento certo.
- **Segurança já em vigor** (commit `1f343ae`): administração só local sem token, token obrigatório atrás de proxy, limites por IP. O assistente usa as mesmas rotas protegidas por `protegerAdministracao`.
- **SSRF:** a lista "colar chave" tem endereços fixos. Endereço livre continua só na administração avançada. `server/security.ts` tem furos conhecidos (`127.evil.com` passa como loopback, faixa 100.64/10, DNS rebinding) e não é escopo da v1 corrigi-los.
- **OpenRouter OAuth** (doc oficial lida em 2026-12-05):
  - `GET https://openrouter.ai/auth?callback_url=…&code_challenge=…&code_challenge_method=S256`, com os opcionais `key_label`, `limit` (USD), `expiration` (`1-hour` … `1-year`, `never`) e `state`.
  - Não há registro de app, client id nem segredo.
  - Callback em `localhost` vale em qualquer porta. Para app hospedado, a doc pede `https://`.
  - Troca: `POST https://openrouter.ai/api/v1/auth/keys` com `{ code, code_verifier, code_challenge_method: "S256" }`, que responde `{ key }`. O código vale 10 minutos.
  - A doc manda não guardar a chave no armazenamento do navegador.
- **Catálogos de preço** (conferidos ao vivo em 2026-12-05):
  - `https://models.dev/api.json`: cerca de 6,8 MB, 327 provedores. Por provedor: `id, env, npm, name, doc, models`, às vezes `api`. Por modelo: `cost.input`/`cost.output` em USD por 1M de tokens e `limit.context`/`limit.output`.
  - `https://openrouter.ai/api/v1/models`: 464 modelos, com `pricing.prompt`/`pricing.completion` em USD **por token**, como texto.
- **Licença:** o repo não tem arquivo de licença, o `package.json` está `private` e `motores/` distribui o Stockfish 18 (GPLv3). Isso não bloqueia esta feature, mas bloqueia abrir o código.

## Abordagens consideradas

1. **Assistente por cima do que já existe (escolhida).** Uma tela nova chama as rotas de administração atuais e quatro rotas novas pequenas. Reaproveita `store.ts`, `providers.ts` e o escopo de modelos. É pouco código novo e não quebra a administração.
2. **Trocar a camada de provedores pelo Vercel AI SDK.** Unifica provedores, mas reescreve o `providers.ts`, que já funciona e tem regras próprias (StepFun com raciocínio, MiniMax, OpenCode). Custo alto sem ganho para o dono.
3. **Só `.env`, sem tela.** O dono edita `OPENAI_API_KEY=` e reinicia. É barato, mas é o oposto do objetivo: quem baixa não sabe disso, e o seed do `.env` só vale na primeira criação do banco (`store.ts`). Fica como caminho alternativo documentado, não como entrada principal.

Do jogo 1 entre "só OpenRouter" e "OpenRouter + colar chave", ficou **OpenRouter + colar chave**. "URL livre" foi descartado para o assistente.

## Design

### 1. Quando o assistente aparece

- O servidor expõe `GET /api/configuracao/estado` (pública, sem segredo). Ela devolve:
  - `temModeloUtilizavel`: existe ao menos um provedor ativo, com chave (ou autenticação `nenhuma`) e com um modelo liberado;
  - `servidorLocal`: o pedido veio de `requisicaoLocal`;
  - `tokenAdministrativoDefinido` (booleano).
- Se `temModeloUtilizavel` for falso, o Início mostra um cartão fixo "Conecte uma IA para jogar contra modelos e rodar o Benchessmark", com botão para `/conectar`. Os modos clássicos (Stockfish, Leela, duas pessoas) continuam funcionando sem IA, então o app não trava o dono nessa tela.
- `/conectar` é uma tela nova (`Tela = 'conectar'`), também alcançável pela administração.

### 2. Portão do servidor hospedado

- Em `/conectar`, se o pedido não é local e não há `TOKEN_ADMINISTRATIVO`, a tela não mostra campos de chave.
- No lugar deles, mostra o passo a passo para definir o token no `.env` e reiniciar.
- Com token definido, a tela pede o token e **valida de verdade** antes de liberar os campos: faz `GET /api/administracao/provedores` com o cabeçalho e só segue com 200. O `autenticarAdmin` de hoje aceita qualquer texto (`src/lib/adminAuth.ts:14-24`); ele passa a gravar o token só depois dessa resposta.
- No próprio PC, sem token, entra direto (mesma regra de `protegerAdministracao`).

### 3. Conectar com OpenRouter

1. O navegador gera `code_verifier` (32 bytes aleatórios em base64url) e `state`. Os dois ficam no `sessionStorage`, nunca na URL.
2. Redireciona para `https://openrouter.ai/auth` com:
   - `callback_url = <origem atual>/conectar/openrouter`;
   - `code_challenge = base64url(SHA-256(verifier))` e `code_challenge_method=S256`;
   - `key_label = "Xeque Régio · <host>"`;
   - `limit` e `expiration` escolhidos na tela antes do clique, com padrão **US$ 5** e **`never`**.
3. No retorno, `/conectar/openrouter?code=…&state=…`:
   - confere o `state`;
   - envia `{ code, code_verifier }` para `POST /api/administracao/openrouter/trocar` (protegida por `protegerAdministracao`);
   - limpa `code`, `state` e `verifier` da barra e do `sessionStorage`.
4. O servidor faz a troca com a OpenRouter (servidor para servidor, sem depender de CORS) e grava a chave num provedor do tipo novo `openrouter`:
   - `baseUrl https://openrouter.ai/api/v1`, `bearer`, `/models`, `/chat/completions`;
   - um provedor `openrouter` só; se já existe, a chave é substituída.
5. Em seguida o servidor descobre os modelos e marca como liberados os da lista "sugeridos" (ver 6). Ele responde só com o estado público do provedor, sem a chave.

### 4. Colar chave

Uma lista fechada de provedores, cada um com nome, endereço fixo, autenticação, caminhos e link "onde pegar a chave":

| Provedor | Tipo novo/atual | Endereço-base | Auth | Modelos | Geração |
|---|---|---|---|---|---|
| OpenRouter (chave colada) | `openrouter` | `https://openrouter.ai/api/v1` | bearer | `/models` | `/chat/completions` |
| OpenAI | `openai` (novo) | `https://api.openai.com/v1` | bearer | `/models` | `/chat/completions` |
| Anthropic | `anthropic` (novo) | `https://api.anthropic.com` | x-api-key | `/v1/models` | `/v1/messages` |
| Google Gemini | `google` (novo) | `https://generativelanguage.googleapis.com/v1beta/openai` | bearer | `/models` | `/chat/completions` |
| MiniMax, StepFun, OpenCode Zen/Go | atuais | como hoje em `store.ts` | como hoje | como hoje | como hoje |
| IA no próprio PC (llama.cpp/Ollama) | `llamacpp` | `http://127.0.0.1:8085/v1` (editável só aqui, só loopback) | nenhuma ou bearer | `/models` | `/chat/completions` |

- Ao colar: `POST /api/administracao/conectar` com `{ tipo, chave }` (e `baseUrl` só para `llamacpp`).
- O servidor valida **antes** de gravar, montando um provedor temporário em memória e chamando `buscarModelos(provedor, false)`, **sem** o catálogo de reserva (que hoje mascara chave errada no StepFun e no MiniMax, `providers.ts:126-152`):
  - 401/403: devolve "chave recusada" e não grava;
  - outro erro (rede, 404, 5xx): grava e avisa "não deu para conferir a chave agora; ela será testada na primeira jogada";
  - deu certo: grava, descobre os modelos e libera os sugeridos.
- `llamacpp`: a rota nova exige endereço loopback (`127.0.0.1`, `::1`, `localhost`) e recusa qualquer outro. Hoje `validarEndereco` só *permite* loopback para esse tipo, não o *exige* (`security.ts:26-38`).
- O Google entra pelo endpoint compatível com OpenAI (Bearer), para não precisar de novo tipo de autenticação. O protocolo `google` nativo continua disponível na administração avançada.

### 5. Preços e estimativa por partida

- Novo `server/precos.ts`:
  - baixa `models.dev/api.json` e `openrouter.ai/api/v1/models`;
  - guarda só o recorte necessário (`provedor → modelo → { entradaUsdPorMilhao, saidaUsdPorMilhao, contexto }`) em `.dados-locais/precos.json`, com validade de 24 h;
  - se a rede falhar, usa o último arquivo; se não houver arquivo, devolve "preço desconhecido";
  - usa `fetchProtegido` com `maximoBytes` explícito: 16 MiB para o models.dev (6,8 MB hoje) e 4 MiB para a lista da OpenRouter (0,9 MB hoje). O padrão de 1 MiB quebraria (`security.ts:61`).
  - A descoberta de modelos do tipo `openrouter` também passa `maximoBytes` de 4 MiB.
- Ligação tipo → chave do models.dev: `openai→openai`, `anthropic→anthropic`, `google→google`, `minimax-*→minimax`, `stepfun→stepfun-ai-step-plan`, `opencode-zen→opencode`, `opencode-go→opencode-go`. Para `openrouter`, usar a lista da própria OpenRouter (converter USD por token para USD por 1M). Nota (conferida ao vivo em 2026-12-05, R10): a chave `stepfun-ai-step-plan` é a do endereço `api.stepfun.ai/step_plan/v1`; `stepfun-step-plan` é a da China (`api.stepfun.com`). O models.dev não traz `cost` em nenhuma das duas hoje, então o tipo `stepfun` fica com preço desconhecido.
- **Estimativa, mostrada como faixa "~US$ típico a US$ pior caso":**
  - custo de uma chamada: `tokens_entrada × preço_entrada + tokens_saida × preço_saida`;
  - `tokens_saida` = limite de saída de `montarPedidoGeracao` (1024, ou 2048/4096 no StepFun);
  - `tokens_entrada` = caracteres do prompt ÷ 4, medidos pelo builder em `promptBase` com dois PGNs: o do 1º lance (típico) e um de 6000 caracteres (o corte de `providers.ts:392`, pior caso);
  - **partida:** típico = 40 lances × 1 chamada × entrada típica; pior caso = 40 lances × 3 chamadas (as tentativas de `escolherJogada`, `providers.ts:542-582`) × entrada máxima;
  - **Benchessmark:** por caso, 1 a 3 chamadas com a entrada sem PGN; por rodada, × número de casos;
  - **séries de partidas:** `partidas × custo da partida`, mostrado antes do botão de rodar a série.
- O texto deixa claro que é estimativa e que o valor real vem da fatura do provedor.

### 5b. OpenAI e Anthropic diretos

Os tipos novos `openai` e `anthropic` precisam de ajustes pequenos em `providers.ts`, que entram na v1:
- `inferir()` devolve `anthropic` para o tipo `anthropic` e `openai-chat` para `openai`.
- A descoberta do tipo `anthropic` envia `anthropic-version` (hoje só a geração envia, `providers.ts:438`) e pede a lista inteira, seguindo a paginação de `/v1/models`.
- Antes de ligar cada tipo, o builder confere na documentação oficial do provedor os campos aceitos pela geração (por exemplo `max_tokens` × `max_completion_tokens` e `temperature` nos modelos de raciocínio da OpenAI) e ajusta `montarPedidoGeracao` por tipo. Não presumir: conferir na doc e testar com uma chamada real.

### 6. Modelos sugeridos

- Na descoberta, liberar automaticamente no máximo 6 modelos por provedor e marcar um como padrão. Os demais ficam descobertos e desligados, e o dono liga na administração.
- Critério da v1:
  1. uma lista curta no código, por tipo de provedor (`MODELOS_SUGERIDOS`), mantida à mão;
  2. se nenhum sugerido existir na resposta do provedor, liberar os 3 primeiros com preço conhecido, do mais barato para o mais caro.
- A lista inicial é do builder, com modelos que existam nos catálogos no dia em que ele montar.

### 7. Desconectar e estado

- Cada provedor conectado aparece em `/conectar` com nome, quantos modelos estão liberados, a chave mascarada (como `publico()` já faz) e o botão **Desconectar**.
- Desconectar apaga a chave e desliga os modelos do provedor por uma rota nova, `DELETE /api/administracao/provedores/:id/chave`. O `PATCH` atual não serve, porque chave vazia mantém a antiga (`index.ts:488`: `dados.chave?.trim()||provedor.chave`), e o `DELETE` do provedor apaga também a configuração. Na OpenRouter, a tela avisa que a chave continua válida lá até ser revogada em openrouter.ai/settings/keys, com o link.

### 8. Textos e administração

- Trocar o texto "PORTAL INTERNO… não são feature pública" por um texto de código aberto: "Configuração deste servidor".
- A administração avançada fica igual, com um botão "Conectar IA (assistente)" no topo.
- Atualizar `README.md` e `docs/provedores.md` com os três caminhos de configuração: assistente, administração e `.env`.

## O que já está decidido

- **Visitantes usam a IA do dono, com limite** (decisão do dono, 2026-12-05). Num servidor hospedado, qualquer visitante pode jogar contra os modelos liberados, como hoje. O freio é o limite por IP e por minuto já existente (`LIMITE_JOGADAS_MODELO_MINUTO`, padrão 30). O Benchessmark e as séries continuam só para o dono (`protegerAdministracao` e `requisicaoLocal`).
  - Por isso, em `/conectar`, quando o servidor não é local, a tela avisa: "Visitantes deste servidor jogam usando a sua chave, até N jogadas por minuto por endereço". O N vem do `.env`.
  - Na OpenRouter, o teto em dólar (padrão US$ 5) é a proteção principal. Para chave colada, a tela avisa que **não há teto de gasto** e sugere criar no provedor uma chave com limite.
  - O cartão "Conecte uma IA" do Início só oferece o botão para quem pode configurar (pedido local, ou dono com token). Um visitante de servidor sem IA vê "O dono deste servidor ainda não conectou uma IA" e continua com os modos clássicos.

- v1 só para o dono; visitantes na fase 2, com chave só em memória de sessão.
- Chave do dono cifrada no disco dele (`store.ts`).
- OpenRouter OAuth + colar chave com lista fechada; sem URL livre no assistente.
- Sem trocar `providers.ts` por biblioteca externa.

## O que fica para o builder

- Layout e textos finais de `/conectar`, seguindo os temas atuais (Salão Régio, Ébano Noturno, Galeria Clara).
- A lista `MODELOS_SUGERIDOS` e a constante de tokens de entrada (medida, não chutada).
- Como guardar o recorte de preços (arquivo único ou por fonte).
- Testes: troca OAuth com servidor falso, recusa de chave 401, portão do servidor hospedado, `precos.ts` sem rede, chave ausente em todas as respostas públicas.

## Riscos e pontos a conferir

- **Divergências entre presets e models.dev:**

  | Provedor | Preset no `store.ts` | models.dev (2026-12-05) |
  |---|---|---|
  | StepFun | `api.stepfun.ai/step_plan/v1` | `api.stepfun.com/step_plan/v1` |
  | OpenCode Go | `opencode.ai/zen/go/v1` | `opencode.ai/inference/go/openai/v1` |

  Não trocar sem testar com chave real.
- O endpoint OpenAI-compatível do Google ainda não foi testado com o pedido de `montarPedidoGeracao`. Testar antes de liberar o tipo `google` no assistente.
- **Callback em `127.0.0.1`:** a doc da OpenRouter garante `localhost` em qualquer porta, mas o projeto abre em `127.0.0.1` por padrão (`APP_HOST`, mensagem de início, Vite). O builder testa o `127.0.0.1` primeiro. Se for recusado, o botão abre a mesma tela em `http://localhost:<porta>/conectar` antes do OAuth, com aviso de que contas e partidas salvas no navegador ficam separadas por endereço. Não mudar o endereço padrão do projeto por causa disso.
- A troca OAuth exige `https` para app hospedado. Num servidor hospedado sem `https`, a tela mostra só "colar chave".
