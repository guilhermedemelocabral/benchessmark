# BYOK custom: endpoint próprio (design curto)

Aprovado pelo dono em 2026-12-05 ("Aprovo assim").

## Intenção

O dono do servidor quer conectar qualquer endpoint de IA que ele mesmo informar (gateway próprio, vLLM, Ollama na rede), não só os provedores da lista fechada. O sistema faz GET nos endereços que o dono informa para descobrir o formato e os modelos, sem pedir caminho, tipo de autenticação nem protocolo.

## Objetivos

- Nova aba **Endpoint próprio** em `/conectar`, com nome (opcional), endereço base e chave (opcional).
- **Buscar modelos** faz GET em `{base}/models` e `{base}/v1/models`, com `Authorization: Bearer` e depois `x-api-key` (com `anthropic-version`), ou sem chave quando o campo está vazio. A forma da resposta diz o formato: Anthropic (`has_more` ou itens com `type: "model"`) ou OpenAI.
- O dono marca os modelos e conecta. Nada é gravado se a descoberta falhar.
- Vários endpoints próprios, cada um um provedor `personalizado` separado. Reconectar o mesmo endereço atualiza o registro em vez de duplicar.
- `http` remoto e rede privada (10/8, 172.16/12, 192.168/16, fc00::/7) liberados só para o tipo `personalizado`, com aviso na tela de que a chave vai sem criptografia.

## Não objetivos

- Parâmetros por modelo (raciocínio, tetos especiais): o endpoint próprio usa o padrão (temperatura, teto de 1024 tokens).
- Preço: fica "desconhecido".
- Visitante configurando endpoint: continua só o dono (local ou token).

## Restrições

- Continua bloqueado: link-local `169.254.0.0/16` (metadados de nuvem), `fe80::/10`, `0.0.0.0`, `::`, `fd00:ec2::254` e `metadata.google.internal`, também na forma IPv4 mapeada em IPv6.
- A chave só vai no corpo do POST e nunca volta nas respostas.
- A busca usa `fetchProtegido` (limite de tamanho, de redirecionamento e de tempo).

## Abordagens

1. **Aba nova no assistente com descoberta automática (escolhida).** Reaproveita o tipo `personalizado` e o `fetchProtegido`; o dono só informa endereço e chave.
2. Mandar o dono para o formulário completo da Administração. Já existe, mas pede caminho, autenticação e protocolo: é o que o pedido quer evitar.
3. Variáveis de ambiente por endpoint. Exige reiniciar o servidor e não serve para vários endpoints.

## Decisões do builder

- Rotas: `POST /api/administracao/endpoint-proprio/descobrir` e `POST /api/administracao/endpoint-proprio`, atrás da mesma proteção da administração.
- O POST de conexão refaz a descoberta no servidor em vez de confiar no que a tela mandou.
- Com um único modelo na lista, ele já vem marcado.
