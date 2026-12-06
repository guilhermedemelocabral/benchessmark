# Testes

## Unitários e integração (Vitest)

São 365 testes em 13 arquivos dentro de `tests/`. Eles cobrem:

- agente de jogadas e validação de lances (`chess.js`), com fallback do Stockfish;
- descoberta de catálogos, protocolo por família e parâmetros enviados aos modelos;
- conexão de IA: assistente `/conectar`, OpenRouter (OAuth com teto de gasto), chave colada e endpoint próprio;
- segurança: endereços bloqueados, redirecionamentos, limites por IP, token administrativo e ausência de chave nas respostas;
- armazenamento criptografado, preços e custos;
- telas de conexão (Testing Library + jsdom).

Nenhum teste chama serviço pago: os provedores são simulados por servidores HTTP locais.

```powershell
npm test
```

## Stockfish

Confere se o Stockfish 18 WASM sobe e devolve uma jogada:

```powershell
npm run test:stockfish
```

## Tudo de uma vez

Lint, testes, build (com checagem de tipos) e Stockfish:

```powershell
npm run verificar
```
