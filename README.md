# Benchessmark

Xadrez no navegador, todo em português do Brasil, com **Stockfish 18** e **Leela (Lc0)** como adversários de verdade. Inclui o **Benchessmark**, um banco de provas que mede como modelos de linguagem jogam em comparação com o Stockfish. Na tela, o jogo se chama **Xeque Régio**.

Código aberto sob a licença **GPL-3.0-or-later** (ver [Licença](#licença)).

## O que tem

- **Duas pessoas no mesmo aparelho**, com nomes, relógios, desfazer, empate, desistência e giro automático do tabuleiro (opcional).
- **Stockfish 18 no servidor**: nativo, se instalado; senão, o WASM em `motores/stockfish-18/`. Níveis de **Fraldinha (400)** a **2500**, mais **Máximo**.
- **Leela (Lc0)** na GPU, local ou remota (ver [`docs/leela-remoto.md`](docs/leela-remoto.md)).
- **Modelos de linguagem** (opcional), com assistência **puro / orientado / precisão régia**. Eles fazem lances legais, mas **ainda jogam mal**; para adversário sério, use Stockfish ou Leela.
- **Benchessmark**: botão no salão ou rota `/benchessmark`. Mede o modelo contra o Stockfish com MultiPV ([`docs/benchessmark.md`](docs/benchessmark.md)).
- **Duelo de motores** (Stockfish × Leela) e duelo/benchmark de modelos (experimental), inclusive pelo terminal:

```powershell
npm run benchmark -- --ajuda
```

```powershell
npm run benchmark -- --a lc0 --b aleatorio --partidas 2 --nivel 1600
```

- Regras completas via `chess.js`: roque, en passant, promoção, afogamento, repetição, cinquenta lances e material insuficiente.
- Relógio por timestamps: ultrarrápida, relâmpago, rápida, clássica, sem relógio ou personalizado (1 a 180 min, incremento até 60 s).
- Posição, PGN, orientação e relógios salvos no navegador; PGN exportado no padrão internacional.
- Temas Salão Régio, Ébano Noturno e Galeria Clara; sons sintetizados com Web Audio; layout para computador, tablet e celular.
- Conexão de IA pelo dono do servidor (OpenRouter, chave colada ou endpoint próprio), com chaves criptografadas em AES-256-GCM.

## Requisitos

- **Node.js 22** ou mais novo (com npm) e **Git**.
- Um navegador atual (Chrome, Edge, Firefox ou Safari).
- Testado no **Windows 11**. O núcleo (servidor Node + Stockfish WASM) não depende do Windows, mas Linux e macOS ainda não foram testados.
- Opcionais, só no Windows:
  - o instalador do Stockfish nativo (`scripts/instalar-stockfish-nativo.ps1`);
  - o instalador da Leela (`npm run lc0:instalar`), que baixa o Lc0 para **NVIDIA com CUDA 12** e uma rede BT4 que usa cerca de 4 GB de VRAM.

## Instalação

1. Clone o repositório:

```powershell
git clone https://github.com/guilhermedemelocabral/benchessmark.git
```

2. Entre na pasta e instale as dependências. O `npm install` também prepara o Stockfish 18 WASM em `public/stockfish/` e `motores/stockfish-18/`:

```powershell
cd benchessmark; npm install
```

3. (Opcional) Crie o arquivo de ambiente. Sem ele, o app usa os padrões:

```powershell
Copy-Item .env.example .env
```

No Linux ou macOS, use `cp .env.example .env`.

## Rodar em desenvolvimento

```powershell
npm run dev
```

Abra `http://127.0.0.1:5173`. A administração fica em `http://127.0.0.1:5173/administracao`.

## Rodar em produção

```powershell
npm run build; npm start
```

Abra `http://127.0.0.1:3000`. Por padrão o servidor só escuta em `127.0.0.1` (`APP_HOST` no `.env`).

**Para hospedar para outras pessoas**, defina `TOKEN_ADMINISTRATIVO` no `.env` (obrigatório) e use o bloco completo do nginx em [`docs/seguranca.md`](docs/seguranca.md#servidor-hospedado-atrás-de-nginx).

## Motores opcionais

- **Stockfish nativo** (mais forte e mais rápido que o WASM), no Windows:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/instalar-stockfish-nativo.ps1
```

- **Leela na GPU** (Windows + NVIDIA):

```powershell
npm run lc0:instalar
```

- **Leela remota** (servidor só com CPU falando com um PC com GPU): ver [`docs/leela-remoto.md`](docs/leela-remoto.md).

Detalhes em [`docs/stockfish.md`](docs/stockfish.md) e [`docs/plano-lc0.md`](docs/plano-lc0.md).

## Conectar uma IA

Os modos clássicos (Stockfish, Leela, duas pessoas) funcionam sem IA. Para jogar contra modelos de linguagem e rodar o Benchessmark, o dono do servidor conecta a própria chave. São três caminhos:

1. **Assistente `/conectar`** (o mais curto). Sem IA conectada, o Início mostra o cartão **Conectar IA**; a administração tem o botão **Conectar IA (assistente)**. Ali:
   - **OpenRouter**: você entra na OpenRouter, aprova e volta. A chave nasce com teto de gasto e validade, escolhidos antes do clique:
     - teto: padrão US$ 5; aceita um valor maior que zero e menor que 1.000.000, com até 2 casas; vazio = sem teto;
     - validade: padrão sem validade.
   - **Colar chave**: escolha o provedor da lista (OpenRouter, OpenAI, Anthropic, Google Gemini, MiniMax, StepFun, OpenCode Zen/Go ou llama.cpp local), siga o link "Onde pegar a chave" e cole. O servidor confere a chave antes de guardar. Chave colada não tem teto aqui: crie no provedor uma chave com limite.
   - **Endpoint próprio**: para qualquer endpoint compatível com OpenAI ou Anthropic (seu gateway, vLLM, Ollama, LM Studio).
     - Informe o endereço base e a chave, se ele pedir.
     - O servidor faz GET em `/models` e `/v1/models`, tenta `Authorization: Bearer` e `x-api-key`, descobre o formato e lista os modelos.
     - Você marca quais vão para as partidas. Dá para conectar vários.
     - Aceita `http` e rede privada (`10.x`, `172.16–31.x`, `192.168.x`), com aviso de que a chave vai sem criptografia; os metadados de nuvem (`169.254.x`) continuam bloqueados.
   - **Conectados**: cada provedor mostra quantos modelos estão liberados, a chave mascarada e o botão **Desconectar**. Desconectar a OpenRouter apaga a chave deste servidor; ela continua válida lá até ser revogada em [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys).
2. **Administração `/administracao`**: controle completo (endereço, autenticação, protocolo por modelo, quais modelos aparecem nas partidas). Passo a passo abaixo.
3. **`.env`**: as variáveis `*_API_KEY` e `*_BASE_URL` de MiniMax, StepFun, OpenCode e llama.cpp (ver `.env.example`) só preenchem os provedores na **primeira execução**, quando `.dados-locais/configuracao.enc` ainda não existe. Depois disso, valem o assistente e a administração.

**Num servidor hospedado, defina `TOKEN_ADMINISTRATIVO` no `.env`: é obrigatório.** Com ele, o assistente e a administração pedem o token.

- **nginx:** use o bloco completo de [`docs/seguranca.md`](docs/seguranca.md#servidor-hospedado-atrás-de-nginx) (`Host $host`, `X-Real-IP`, `X-Forwarded-For` e `X-Forwarded-Proto`). Com a configuração mínima, todo visitante parece estar no próprio servidor e, sem token, qualquer um abriria os campos de chave.
- **OpenRouter:** nesse caso, a conexão precisa de https.
- **Visitantes:** jogam contra os modelos liberados usando a chave do dono, até `LIMITE_JOGADAS_MODELO_MINUTO` jogadas por minuto por endereço (padrão 30).

Antes de publicar, o dono confere a conexão com chaves reais pelo roteiro em [`docs/verificacao-manual-byok.md`](docs/verificacao-manual-byok.md).

## Administração dos modelos

1. Entre em **Administração** pela tela inicial.
2. Escolha um dos provedores já preparados ou clique em **Adicionar**.
3. Confirme o endereço da API e o tipo de autenticação.
4. Informe a chave de acesso quando necessária.
5. Clique em **Salvar conexão**.
6. Clique em **Buscar modelos**.
7. Ajuste o protocolo de modelos que precisem de roteamento especial.
8. Ative **Liberado** somente nos modelos que devem aparecer para o jogador.
9. Escolha um modelo padrão.
10. Clique em **Salvar catálogo**.

A tela normal recebe apenas um identificador público, o nome do provedor, o nome amigável e o estado do modelo. Chaves, cabeçalhos e configurações privadas não são enviados ao frontend.

## MiniMax — formato OpenAI

Preset incluído:

- Endereço-base: `https://api.minimax.io/v1`
- Descoberta: `GET /models`
- Geração: `POST /chat/completions`
- Modelo inicial conhecido: `MiniMax-M3`
- Autenticação: Bearer

## MiniMax — formato Anthropic

Preset incluído:

- Endereço-base: `https://api.minimax.io/anthropic`
- Descoberta: `GET /v1/models`
- Geração: `POST /v1/messages`
- Modelo inicial conhecido: `MiniMax-M3`
- Autenticação padrão: `X-Api-Key`, editável na administração

## StepFun — Step Plan

Preset incluído:

- Endereço-base: `https://api.stepfun.ai/step_plan/v1`
- Descoberta tentada em `GET /models`
- Geração: `POST /chat/completions`
- Catálogo conhecido de reserva: `step-3.7-flash`, `step-3.5-flash-2603` e `step-3.5-flash`

Quando a listagem não está disponível, o servidor mantém o catálogo conhecido, sem fingir que houve uma consulta bem-sucedida.

## OpenCode Zen

Preset incluído:

- Endereço-base: `https://opencode.ai/zen/v1`
- Descoberta: `GET /models`
- Roteamento por modelo:
  - famílias GPT/Codex: Respostas no formato OpenAI;
  - famílias Claude e Qwen: Mensagens no formato Anthropic;
  - famílias Gemini: Conteúdo no formato Google;
  - demais famílias compatíveis: Conversa no formato OpenAI.

O protocolo pode ser corrigido manualmente para cada modelo.

## OpenCode Go

Preset incluído:

- Endereço-base: `https://opencode.ai/zen/go/v1`
- Descoberta: `GET /models`
- MiniMax e Qwen usam inicialmente o formato Anthropic.
- As demais famílias usam inicialmente Conversa no formato OpenAI.

O catálogo real vem do endpoint e o protocolo continua editável.

## llama.cpp local na porta 8085

Preset incluído:

- Endereço-base: `http://127.0.0.1:8085/v1`
- Descoberta: `GET /models`
- Geração: `POST /chat/completions`
- Sem autenticação por padrão

Exemplo para uma instalação existente do `llama-server`:

```powershell
.\llama-server.exe -m "C:\modelos\seu-modelo.gguf" --host 127.0.0.1 --port 8085
```

Depois, abra o provedor **llama.cpp local** e clique em **Buscar modelos**.

## Provedor personalizado

O preset personalizado permite editar:

- endereço-base;
- caminho de descoberta;
- caminho de geração;
- Bearer, `X-Api-Key` ou nenhuma autenticação;
- tempo limite;
- catálogo manual;
- protocolo por modelo.

Regras de endereço:

- aceita `http` e rede privada (`10.x`, `172.16–31.x`, `192.168.x`), com aviso de que a chave vai sem criptografia;
- continuam bloqueados os esquemas perigosos e os endereços de metadados de nuvem (`169.254.x`, `fe80::`, `metadata.google.internal`);
- o servidor não manda a chave num redirecionamento de https para http nem para outro domínio.

## Armazenamento local e chaves

A pasta `.dados-locais` contém:

- uma chave mestra local, quando `CHAVE_MESTRA_LOCAL` não foi fornecida;
- um arquivo de configuração criptografado.

Essa pasta está no `.gitignore`. Para apagar todas as chaves e restaurar os presets:

```powershell
Remove-Item .dados-locais\configuracao.enc,.dados-locais\chave-mestra.bin -Force -ErrorAction SilentlyContinue
```

## Estrutura

- `src/components`: telas, tabuleiro, peças e controles.
- `src/workers`: motor clássico no navegador.
- `src/lib`: relógio, sons, notação, API e persistência.
- `server`: Stockfish, Leela, armazenamento criptografado, segurança de endpoints e adaptadores de protocolo.
- `motores`: Stockfish 18 WASM do servidor e, depois de instalados, Lc0 e redes.
- `scripts`: preparo do Stockfish, instaladores e benchmark headless.
- `tests`: testes Vitest (ver [`docs/testes.md`](docs/testes.md)).
- `docs`: arquitetura, segurança, protocolos e decisões de projeto.

## Testes

```powershell
npm test
```

Verificação completa (lint, testes, build com checagem de tipos e Stockfish), a mesma que precisa passar antes de um pull request:

```powershell
npm run verificar
```

A suíte não chama serviços pagos: os provedores são simulados.

## Limites conhecidos

- Os níveis do Stockfish usam `UCI_LimitStrength` / Elo aproximado; não são classificações FIDE oficiais. O nível **Máximo** joga sem freio.
- **Modelos ainda não jogam bem.** O servidor só garante lance legal (lista fechada + revalidação + fallback Stockfish). A qualidade de jogo é uma limitação conhecida, não um defeito de conexão.
- Chamadas reais a serviços pagos dependem das chaves de quem hospeda.

## Como contribuir

1. Abra uma issue descrevendo o problema ou a ideia antes de um pull request grande.
2. Faça um fork e crie um branch.
3. Mantenha o código, as mensagens e a interface em português do Brasil.
4. Rode `npm run verificar` e só envie o pull request com tudo passando.
5. Nunca envie chaves, `.env` ou `.dados-locais/`. Em exemplos e testes, use os endereços de documentação `198.51.100.x` e `203.0.113.x` e nomes genéricos.

## Segurança

Achou uma vulnerabilidade? Não abra issue pública: use **Security → Report a vulnerability** neste repositório. O modelo de segurança está em [`docs/seguranca.md`](docs/seguranca.md).

## Licença

Copyright (C) 2026 os autores do Benchessmark.

Este programa é software livre: você pode redistribuí-lo e/ou modificá-lo sob os termos da **GNU General Public License** publicada pela Free Software Foundation, na versão 3 ou (a seu critério) qualquer versão posterior. Ele é distribuído na esperança de ser útil, mas **sem nenhuma garantia**. O texto completo está em [`LICENSE`](LICENSE).

O Stockfish e a Leela (Lc0) também são GPLv3. As demais dependências e suas licenças estão em [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
