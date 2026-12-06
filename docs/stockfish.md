# Stockfish 18

## Motor incluído

O Xeque Régio inclui o Stockfish 18 real, com rede NNUE completa, em `motores/stockfish-18`.

Arquivos principais:

- `stockfish-18.cjs`: lançador UCI.
- `stockfish-18.wasm`: motor completo com aproximadamente 108 MB.
- `stockfish-18-lite-single.cjs` e `.wasm`: opção de compatibilidade.
- `LICENCA-GPL-3.txt`: licença integral.
- `VERSAO.txt`: versão empacotada.

A edição de compatibilidade não é escolhida enquanto a edição completa estiver disponível.

## Processo UCI persistente

O servidor inicia o motor somente quando necessário e o mantém ativo. Isso evita recarregar a rede neural a cada jogada.

A integração usa:

- `Threads`;
- `Hash`;
- `MultiPV`;
- `UCI_LimitStrength`;
- `UCI_Elo`;
- `Skill Level`;
- `UCI_ShowWDL`;
- `Move Overhead`;
- `searchmoves` para avaliar uma jogada específica;
- `Clear Hash` no início de cada caso do Benchessmark;
- `SyzygyPath` quando configurado.

As análises entram em uma fila para impedir que duas solicitações escrevam simultaneamente no mesmo processo. Cada análise possui limite de tempo e sinal de cancelamento.

## Níveis

Nomenclatura por Elo aproximado (**Fraldinha**/400 → 2500) + **Máximo**.

| Nível | Limitação | Tempo-base |
|---|---:|---:|
| Fraldinha (400) | quase aleatório · MultiPV amplo + lances fracos | 80 ms |
| 800–1200 | abaixo do mínimo UCI (~1320): Skill 0 + MultiPV com lances fracos | 100–160 ms |
| 1400–1800 | UCI_LimitStrength + Skill | 220–450 ms |
| 2000–2500 | UCI_LimitStrength mais alto | 650–1800 ms |
| Máximo | sem limitação | até 30 s no servidor nativo |

Os valores de Elo são parâmetros internos do Stockfish (e, abaixo de ~1320, seleção MultiPV), não uma certificação de rating. Quando há relógio, o motor reduz o tempo de reflexão para não consumir uma parte imprudente do saldo.

## Executável nativo

No Windows, rode `powershell -ExecutionPolicy Bypass -File scripts/instalar-stockfish-nativo.ps1`.

O instalador:

1. identifica as instruções disponíveis quando possível;
2. baixa um pacote oficial;
3. extrai o executável;
4. envia `uci` e `isready` para comprovar compatibilidade;
5. tenta uma arquitetura mais universal quando necessário;
6. grava o executável em `.dados-locais/motores/stockfish.exe`;
7. registra a origem e a arquitetura.

Ordem automática de tentativa, sempre validada com `uci` e `isready` no computador do usuário:

1. AVX-512 ICL;
2. VNNI 512;
3. AVX-512;
4. AVX-VNNI;
5. BMI2;
6. AVX2;
7. SSE 4.1 com POPCNT;
8. x86-64 universal.

A versão WebAssembly completa permanece disponível se o download ou a compatibilidade nativa falhar.

## Ajuste de desempenho

Variáveis:

- `STOCKFISH_EXECUTAVEL`;
- `STOCKFISH_THREADS`;
- `STOCKFISH_HASH_MB`;
- `STOCKFISH_SYZYGY_PATH`.

O valor automático reserva um núcleo para o sistema quando possível. No executável nativo, o servidor admite até 256 fluxos e ativa `NumaPolicy=hardware` acima de 64. A hash automática pode chegar a 4096 MB; uma configuração explícita pode chegar a 8192 MB. No WebAssembly, os limites são menores para preservar estabilidade. A memória é calculada a partir da RAM e limitada para evitar pressão excessiva.

## Tablebases

Tablebases Syzygy não acompanham o pacote porque conjuntos completos podem ocupar muitos gigabytes. Uma pasta existente pode ser apontada em `STOCKFISH_SYZYGY_PATH`; o servidor configura `SyzygyPath` e `SyzygyProbeDepth` durante a inicialização.

## Teste isolado

Em uma única linha do PowerShell:

```powershell
npm run test:stockfish
```

O teste inicia o motor completo, confirma o nome Stockfish 18, espera `uciok` e `readyok`, analisa a posição inicial e valida a UCI devolvida.
