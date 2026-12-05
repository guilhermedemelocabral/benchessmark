# Chess

Jogo de xadrez autoral para navegador, inteiramente em português do Brasil, com tabuleiro grande, peças vetoriais próprias, sons, relógios, partida local e **Stockfish 18** / **Leela** como adversários de verdade. Modelos de linguagem podem ser ligados, mas **ainda não jogam bem**.

## O que está incluído

- **Duas pessoas no mesmo dispositivo**, com nomes, relógios, desfazer, empate, desistência e inversão automática opcional.
- **Stockfish 18 no servidor** (nativo se instalado, senão WASM Node em `motores/stockfish-18/`) + **Leela (Lc0)** na GPU. O browser só exibe; o cálculo pesado fica no note.
- Níveis: **Fraldinha (400)** → **2500** + **máximo**. Instalar SF nativo: `INSTALAR_STOCKFISH_MAXIMO.bat`.
- Instalação da Leela: `npm run lc0:instalar`. Detalhes: `docs/stockfish.md`, `docs/plano-lc0.md`.
- **Modelos** (opcional): assistência **puro / orientado / precisão régia**. Pipeline pronto; **o jogo ainda é fraco**. Para adversário sério, use Stockfish ou Leela.
- **Benchessmark** (medir modelo vs SF MultiPV): botão no salão ou `/benchessmark`. Doc: `docs/benchessmark.md`.
- **Duelo de motores** (SF/Lc0) e duelo/benchmark de modelos (experimental).
- **Benchmark headless** no terminal:

```powershell
npm run benchmark -- --ajuda
npm run benchmark -- --a lc0 --b aleatorio --partidas 2 --nivel 1600
```
- Regras completas por `chess.js`: xeque, xeque-mate, roque, en passant, promoção, afogamento, repetição, cinquenta lances e material insuficiente.
- Relógio baseado em timestamps, com ultrarrápida, relâmpago, rápida, clássica, partida sem relógio e configuração personalizada de 1 a 180 minutos com até 60 segundos de incremento.
- Persistência da posição, do PGN, da orientação e dos relógios no navegador.
- Histórico visível com letras das peças em português; PGN exportado no padrão internacional.
- Temas Salão Régio, Ébano Noturno e Galeria Clara.
- Sons sintetizados localmente com Web Audio API.
- Assistente `/conectar` para o dono ligar uma IA: OpenRouter (OAuth com teto de gasto) ou chave colada.
- Administração local separada em `/administracao`.
- Chaves criptografadas com AES-256-GCM no servidor local.
- Descoberta de modelos e escopo “Mostrar nas partidas”.
- Presets para MiniMax, StepFun, OpenCode Zen, OpenCode Go e llama.cpp na porta 8085.
- Interface adaptada para computador, tablet, celular e paisagem.

## Requisitos no Windows

- Windows 10 ou Windows 11.
- Node.js 22 LTS ou versão compatível posterior.
- npm incluído com o Node.js.

O projeto é executado nativamente. Não é necessário instalar uma camada Linux nem um sistema de contêineres.

## Início rápido

No Windows, depois de instalar o Node.js, dê dois cliques em `INICIAR_XEQUE_REGIO.bat`. O pacote já contém o build pronto: o arquivo inicia o servidor local e abre o navegador sem precisar instalar dependências. Caso o build tenha sido removido, ele oferece a reconstrução pelo npm.

## Instalação manual

Abra o PowerShell na pasta onde o projeto foi extraído.

```powershell
npm install
```

Para criar um arquivo de ambiente opcional:

```powershell
Copy-Item .env.example .env
```

## Desenvolvimento

```powershell
npm run dev
```

Abra `http://127.0.0.1:5173`.

A administração fica em `http://127.0.0.1:5173/administracao`.

## Produção local

O build incluído é autocontido no servidor. Para apenas executar:

```powershell
node .\dist-server\index.cjs
```

Para reconstruir a partir do código-fonte e iniciar:

```powershell
npm install; npm run build; npm start
```

Abra `http://127.0.0.1:3000`.

Para hospedar atrás de nginx, defina `TOKEN_ADMINISTRATIVO` (obrigatório) e use o bloco completo do proxy em [`docs/seguranca.md`](docs/seguranca.md#servidor-hospedado-atrás-de-nginx).

O arquivo `VERIFICAR_XEQUE_REGIO.bat` executa a validação completa com um duplo clique.

## Verificações

```powershell
npm run typecheck
```

```powershell
npm run lint
```

```powershell
npm test
```

```powershell
npx playwright install chromium; npm run build; npm run test:e2e
```

```powershell
npm run verificar
```

## Modelos — estado atual

Os modelos **estão conectados e fazem lances legais**. Isso não significa que joguem xadrez.

Hoje o típico é:

- lance legal, mas fraco ou sem plano;
- recusa/alucinação → o servidor descarta e o Stockfish entra no lugar;
- mesmo com **precisão régia** (lista do SF + modelo escolhe), o nível fica longe de um motor.

Use modelo para testar provedor, prompt e Benchessmark. **Não use como adversário.** Força de verdade: Stockfish (níveis 400–máximo) ou Leela na GPU.

## Conectar uma IA

Os modos clássicos (Stockfish, Leela, duas pessoas) funcionam sem IA. Para jogar contra modelos de linguagem e rodar o Benchessmark, o dono do servidor conecta a própria chave. São três caminhos:

1. **Assistente `/conectar`** (o mais curto). Sem IA conectada, o Início mostra o cartão **Conectar IA**; a administração tem o botão **Conectar IA (assistente)**. Ali:
   - **OpenRouter**: você entra na OpenRouter, aprova e volta. A chave nasce com teto de gasto (padrão US$ 5) e validade (padrão sem validade), escolhidos antes do clique. O teto aceita um valor maior que zero e menor que 1.000.000, com até 2 casas; vazio = sem teto.
   - **Colar chave**: escolha o provedor da lista (OpenRouter, OpenAI, Anthropic, Google Gemini, MiniMax, StepFun, OpenCode Zen/Go ou llama.cpp local), siga o link "Onde pegar a chave" e cole. O servidor confere a chave antes de guardar. Chave colada não tem teto aqui: crie no provedor uma chave com limite.
   - **Endpoint próprio**: informe o endereço base de qualquer endpoint compatível com OpenAI ou Anthropic (seu gateway, vLLM, Ollama, LM Studio) e a chave, se ele pedir. O servidor faz GET em `/models` e `/v1/models`, tenta `Authorization: Bearer` e `x-api-key`, descobre o formato e lista os modelos; você marca quais vão para as partidas. Dá para conectar vários. Aceita `http` e rede privada (`10.x`, `172.16–31.x`, `192.168.x`), com aviso de que a chave vai sem criptografia; os metadados de nuvem (`169.254.x`) continuam bloqueados.
   - **Conectados**: cada provedor mostra quantos modelos estão liberados, a chave mascarada e o botão **Desconectar**. Desconectar a OpenRouter apaga a chave deste servidor; ela continua válida lá até ser revogada em [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys).
2. **Administração `/administracao`**: controle completo (endereço, autenticação, protocolo por modelo, quais modelos aparecem nas partidas). Passo a passo abaixo.
3. **`.env`**: as variáveis `*_API_KEY` e `*_BASE_URL` de MiniMax, StepFun, OpenCode e llama.cpp (ver `.env.example`) só preenchem os provedores na **primeira execução**, quando `.dados-locais/configuracao.enc` ainda não existe. Depois disso, valem o assistente e a administração.

**Num servidor hospedado, defina `TOKEN_ADMINISTRATIVO` no `.env`: é obrigatório.** Com ele, o assistente e a administração pedem o token. Atrás de nginx, use o bloco completo de [`docs/seguranca.md`](docs/seguranca.md#servidor-hospedado-atrás-de-nginx) (`Host $host`, `X-Real-IP`, `X-Forwarded-For` e `X-Forwarded-Proto`): com a configuração mínima do nginx, todo visitante parece estar no próprio servidor e, sem token, qualquer um abriria os campos de chave. A conexão pela OpenRouter precisa de https nesse caso. Visitantes do servidor jogam contra os modelos liberados usando a chave do dono, até `LIMITE_JOGADAS_MODELO_MINUTO` jogadas por minuto por endereço (padrão 30).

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

Exemplo para uma instalação existente do `llama-server.exe`:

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

Endereços remotos sem HTTPS são bloqueados. HTTP é permitido somente no loopback. Endereços de metadata, esquemas perigosos e redes privadas não autorizadas são rejeitados.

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
- `src/workers`: motor clássico.
- `src/lib`: relógio, sons, notação, API e persistência.
- `server`: armazenamento criptografado, segurança de endpoints e adaptadores de protocolo.
- `tests`: regras, relógio, interface, provedores e servidor.
- `e2e`: fluxos Playwright para computador e celular.
- `docs`: arquitetura, direção visual, segurança e protocolos.

## Limites conhecidos

- Os níveis do Stockfish usam `UCI_LimitStrength` / Elo aproximado; não são classificações FIDE oficiais. O nível **Força máxima** joga sem freio.
- A primeira carga do Stockfish baixa ~110 MB de WASM (build completo). O script `npm run stockfish` garante os binários em `public/stockfish/`.
- Chamadas reais aos serviços pagos dependem das chaves do usuário. A suíte automatizada não consome créditos.
- **Modelos ainda não jogam bem.** O servidor só garante lance legal (lista fechada + revalidação + fallback Stockfish). Qualidade de jogo continua ruim; isso é limitação conhecida, não bug de conexão.
- Nesta sandbox de criação, o Chromium instalado possui uma política gerenciada que bloqueia todas as URLs. Por isso os testes Playwright e as capturas automáticas não puderam navegar até o servidor local aqui; a suíte está incluída para execução normal no Windows. Foram executados 20 testes de DOM, idioma, regras, relógio, servidor e protocolos, além do build e de um teste HTTP do servidor de produção.
