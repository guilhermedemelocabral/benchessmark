# Armazenamento local

## Navegador

### Contas (nickname + senha)

Cadastro simples só neste aparelho (`xeque-regio:contas:v1`):

- **Nickname** + **senha** (mín. 4 caracteres), com hash SHA-256 + salt no `localStorage`.
- Por conta: preferências (tema, tabuleiro, som, **nível de CPU**, **controle de tempo**), histórico de partidas.
- A senha **não é enviada a nenhum servidor** — só isola contas no mesmo navegador (ex.: papai e filho).

A **sessão ativa** (última conta autenticada) fica em `localStorage` (`xeque-regio:sessao-ativa:v1`). O mesmo navegador **reentra automaticamente** na próxima visita. “Sair / trocar conta” limpa a sessão e pede senha de novo. O **×** ao lado do nickname remove a conta deste aparelho.

**F5 / Ctrl+F5** volta ao salão (não reabre a partida no meio). A partida em andamento continua disponível em **Retomar** ou pode ser **Descartada**.

### Outros dados

Preferências de espelho usam `localStorage` (`xeque-regio:preferencias:v1`).

A **partida em andamento** fica em chave por **nickname** (`xeque-regio:partida:v2:<nome>`). Outro computador, outro perfil de navegador ou outra conta não enxerga essa partida.

O arquivo global de partidas (`xeque-regio:arquivo-partidas:v1`) permanece como backup; o histórico por conta é a fonte principal na home.

## Servidor

`.dados-locais/configuracao.enc` contém os provedores e chaves cifrados. `.dados-locais/chave-mestra.bin` contém uma chave aleatória quando não foi informada `CHAVE_MESTRA_LOCAL`.

Copiar apenas o arquivo cifrado para outro computador sem a chave mestra não permite abri-lo.
