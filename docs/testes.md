# Testes

## Unitários e integração leve

- regras especiais;
- xeque-mate e material insuficiente;
- relógio e incremento;
- notação em português;
- parsing dos catálogos;
- protocolo por família;
- rejeição de jogada ilegal;
- resposta do servidor;
- ausência de chave nas APIs;
- contrato de idioma nas telas principais e nos rótulos acessíveis;
- controle de tempo personalizado;
- interface inicial em português;
- movimento por toque no DOM.

A validação atual contém 20 testes distribuídos em 7 arquivos.

Execução:

```powershell
npm test
```

## Navegador

A suíte Playwright inicia a produção local e executa os fluxos em 1440 × 900 e 390 × 844.

```powershell
npx playwright install chromium; npm run build; npm run test:e2e
```

As capturas são gravadas em `test-results`.
