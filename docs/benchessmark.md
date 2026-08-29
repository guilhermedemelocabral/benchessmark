# Benchessmark

## Finalidade

O Benchessmark compara modelos de linguagem nas mesmas posições e com a mesma referência do Stockfish 18. Ele mede decisões de xadrez e confiabilidade do protocolo; não pretende substituir ratings obtidos por partidas completas.

## Suítes

### Rápida

Seis posições representativas:

- mate imediato;
- abertura clássica;
- estrutura posicional;
- tática;
- final de peões;
- meio-jogo complexo.

### Completa

Dezoito posições, incluindo mates, abertura espanhola, gambito da dama, siciliana, índia do rei, Caro-Kann, finais, defesa e material desequilibrado.

## Procedimento por item

1. Limpa a hash do motor de referência.
2. Analisa a posição por 1600 ms com MultiPV 10 e força ilimitada.
3. Envia o mesmo conjunto de referência ao protocolo do modelo quando o modo é assistido.
4. Desativa o controle de qualidade automático para não esconder a escolha real do modelo.
5. Valida o formato e a legalidade.
6. Avalia a jogada escolhida; se ela não estiver no Top 10, usa `searchmoves` para medi-la separadamente.
7. Calcula as métricas.

## Métricas

### Nota

A nota possui até 80 pontos de qualidade e até 20 de confiabilidade.

A qualidade decai exponencialmente conforme a perda em centipeões. Uma jogada igual à primeira linha recebe os 80 pontos de qualidade. Resposta válida na primeira tentativa recebe 20 pontos de confiabilidade; correções reduzem esse valor. Uso de alternativa automática zera a parte de confiabilidade.

### Perda em centipeões

Diferença entre a avaliação da primeira linha e a avaliação da escolha, do ponto de vista do lado a jogar. Valores de mate são convertidos para uma escala alta e a perda exibida é limitada a 5000 para manter os relatórios manejáveis.

### Legalidade

Indica que o modelo produziu uma escolha parseável e legal sem depender da alternativa. O resumo também separa a taxa de **válida na primeira resposta**, para distinguir um modelo preciso de outro que só acerta depois de correções.

### Top 1 e Top 3

Compara a UCI escolhida com a primeira linha e com as três primeiras linhas MultiPV.

### Latência

Mede o tempo do protocolo do modelo, incluindo correções. A análise de referência é feita antes e reaproveitada, para não ser contabilizada duas vezes.

## Modos de comparação

- **Modelo puro:** inteligência bruta.
- **Orientado:** capacidade de escolher entre dez boas opções.
- **Precisão Régia:** comportamento da experiência de jogo, com conjunto mais curto.

No Benchessmark, o controle de qualidade que substituiria uma jogada fraca é desligado. Assim, a nota reflete a escolha do modelo. A alternativa ainda é registrada para manter a operação segura, mas não transforma uma saída inválida em resposta válida.

## Exportação

JSON contém casos, modelos, motor, resultados, falhas e resumo. CSV contém uma linha por modelo e posição.

## Reprodutibilidade e limites

Tempos fixos reduzem variação, mas hardware, carga da máquina, versão do modelo, comportamento do provedor e não determinismo residual podem alterar resultados. Para comparações sérias:

- use a mesma máquina;
- mantenha a mesma compilação do Stockfish;
- execute os modelos na mesma suíte e no mesmo modo;
- repita a suíte mais de uma vez;
- registre a data e a identificação exata do modelo.
