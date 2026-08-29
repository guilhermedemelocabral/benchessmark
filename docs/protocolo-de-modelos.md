# Protocolo de jogadas

## Entrada

O servidor fornece ao modelo:

- FEN;
- PGN;
- cor;
- estilo;
- relógios;
- controle de tempo;
- lista UCI legal;
- lista SAN correspondente.

## Saída esperada

```json
{"jogada":"e2e4"}
```

Promoção:

```json
{"jogada":"e7e8q"}
```

## Validação

- JSON único;
- campo `jogada` ou `move`;
- padrão UCI;
- presença exata na lista legal;
- aplicação em uma nova instância da posição;
- no máximo três respostas, contando a primeira;
- nenhuma exposição de raciocínio interno.

## Concorrência

A solicitação contém ID da partida, ID da posição e FEN. O cliente mantém um `AbortController`, um identificador da solicitação ativa e só aplica a resposta quando o ID da posição e o FEN continuam iguais aos da origem.
