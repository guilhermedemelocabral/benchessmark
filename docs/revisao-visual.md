# Revisão visual

## Viewports previstas na folha de estilos e nos testes

- 1440 × 900;
- 1280 × 800;
- 1024 × 768;
- 430 × 932;
- 390 × 844;
- 360 × 800;
- celular em paisagem com altura reduzida.

## Estados cobertos

- salão inicial;
- preparação dos três modos;
- tabuleiro com orientação branca ou preta;
- promoção;
- resultado;
- histórico móvel;
- preferências;
- administração;
- catálogo vazio;
- mensagens de sucesso e erro;
- relógio urgente.

## Ajustes realizados durante a implementação

- Tabuleiro passou a usar moldura em múltiplas camadas em vez de uma borda plana.
- Peças foram desenhadas em SVG para manter nitidez em todas as larguras.
- No celular, o painel lateral passou a ser uma folha inferior.
- Nomes longos de modelos e provedores usam truncamento seguro.
- A tabela administrativa vira uma sequência de blocos em telas estreitas.
- O layout em paisagem move os relógios para a lateral do tabuleiro.

## Execução nesta sandbox

O Chromium disponibilizado no ambiente possui a política gerenciada `URLBlocklist: ["*"]`. Ela bloqueou a navegação do Playwright antes do carregamento do servidor local. A suíte e os caminhos de captura estão incluídos, mas as imagens finais devem ser geradas no Windows com `npm run test:e2e`.

A validação feita aqui cobriu renderização via DOM, interação por toque nas casas, CSS responsivo estático, typecheck, lint, testes unitários, testes de servidor e build de produção.

## Validação final adicional

- O build de produção gerou os assets da interface, do tabuleiro e do Worker sem falhas.
- O servidor de produção serviu a tela inicial e `/administracao` com código HTTP 200.
- A suíte de idioma percorreu salão, preparação, partida, preferências e administração, incluindo rótulos acessíveis.
- O controle personalizado foi verificado na interface com limites em português.
- A confirmação de exclusão administrativa usa um diálogo próprio, evitando textos nativos dependentes do idioma do navegador.
