# Xeque Régio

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
