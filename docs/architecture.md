# Arquitetura

## Visão geral

O Xeque Régio usa uma aplicação React/Vite e um pequeno servidor Express. A separação existe principalmente para impedir que credenciais sejam incorporadas ao bundle do navegador. O build final empacota as dependências do servidor em `dist-server/index.cjs`, permitindo executar o jogo apenas com Node.js.

## Camadas

### Núcleo da partida

`Partida.tsx` mantém uma instância de `Chess`, aplica somente movimentos legais e sincroniza posição, histórico, relógios e persistência. O cliente revalida qualquer lance automático antes de aplicá-lo.

### Tabuleiro e peças

`Tabuleiro.tsx` desenha as 64 casas sem uma biblioteca visual de tabuleiro. `Peca.tsx` contém um conjunto vetorial próprio com acabamento de marfim e ébano. Isso evita a aparência padrão de componentes prontos.

### Relógio

O estado armazena o saldo consolidado e um marco temporal. A exibição calcula `saldo - (agora - marco)` somente para o lado ativo. O intervalo serve apenas para redesenhar a tela; ele não é a fonte da verdade.

### Stockfish 18

`src/lib/stockfish.ts` carrega o Stockfish 18 em WASM (binários em `public/stockfish/`). Com isolamento cross-origin (COOP/COEP), prefere o build multi-thread completo; caso contrário, usa o build single-thread completo; se falhar, tenta o lite e por fim o Minimax em `motorClassico.worker.ts`.

Níveis mapeiam para `UCI_LimitStrength`, `UCI_Elo`, `Skill Level`, `Hash` e `movetime`. O nível **forte** joga em força plena.

### Provedores

`server/providers.ts` reúne descoberta, normalização de catálogos, roteamento por protocolo, geração, parsing e validação das jogadas.

Protocolos implementados:

- Conversa no formato OpenAI;
- Respostas no formato OpenAI;
- Mensagens no formato Anthropic;
- Conteúdo no formato Google.

### Segredos

`server/store.ts` usa AES-256-GCM. O frontend nunca recebe o campo de chave. IDs públicos de modelos são hashes estáveis do provedor e do identificador técnico.

### Segurança de rede

`server/security.ts` valida protocolo, DNS, loopback, redes privadas, redirects, timeout e tamanho máximo. A administração é local por padrão.

## Fluxo de jogada do modelo

1. O navegador envia FEN, PGN, cor, relógios e identificação pública do modelo.
2. O servidor resolve o modelo somente entre os itens liberados.
3. O servidor recria a posição e calcula sua própria lista legal.
4. O modelo recebe uma lista fechada de jogadas.
5. A resposta é reduzida a um único JSON.
6. O movimento deve existir exatamente na lista legal.
7. Uma segunda instância de `Chess` aplica o movimento.
8. O cliente compara novamente com a posição que originou a requisição.
9. Respostas atrasadas são ignoradas.
10. Em falha, o Stockfish (ou o Minimax de reserva) escolhe a jogada.
