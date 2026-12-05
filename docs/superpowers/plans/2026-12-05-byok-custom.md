# BYOK custom (endpoint próprio) — plano

**Goal:** o dono conecta qualquer endpoint OpenAI ou Anthropic informando só endereço e chave; o servidor descobre caminho, autenticação, formato e modelos por GET.

**Spec:** docs/superpowers/specs/2026-12-05-byok-custom-design.md

**Execução:** nativa nesta sessão, com uma revisão independente do branch inteiro no fim.

## Global Constraints

- Só o tipo `personalizado` ganha `http` remoto e rede privada; os outros tipos não mudam.
- Sempre bloqueados: `169.254.0.0/16`, `fe80::/10`, `0.0.0.0`, `::`, `fd00:ec2::254`, `metadata.google.internal`, inclusive como `::ffff:a.b.c.d`.
- A chave nunca aparece em resposta, URL ou armazenamento do navegador.
- Textos da interface em português do Brasil.

## Review Focus

1. Endereço com `/v1` no fim e sem `/v1`: os dois têm de achar a lista (`juntarUrl` tira o `/v1` duplicado).
2. Gateway que aceita bearer e x-api-key: fica bearer (primeiro que deu certo).
3. Lista vazia ou HTML no lugar de JSON: erro claro, nada gravado.
4. Reconectar o mesmo endereço não duplica o provedor.
5. IPv4 mapeado em IPv6 (`::ffff:169.254.169.254`) continua bloqueado.

### Task 1: segurança do endereço

- Modify: `server/security.ts` — `validarEndereco(valor, tipo)`: para `personalizado`, aceitar `http` remoto e IP privado, recusando `sempreBloqueado(ip)`.
- Test: `tests/endpoint-proprio.test.ts` — `validarEndereco('http://198.51.100.20:8080/v1','personalizado')` resolve; `http://192.168.1.5:8080/v1` resolve; `http://169.254.169.254/` e `http://[::ffff:169.254.169.254]/` e `http://[fd00:ec2::254]/` rejeitam; `validarEndereco('http://198.51.100.20/v1','openai')` rejeita com "HTTPS"; `https://192.168.1.5/v1` com `openai` rejeita com "rede privada".

### Task 2: descoberta e conexão no servidor

- Create: `server/endpointProprio.ts`
  - `descobrirEndpoint(entrada: { baseUrl: string; chave: string }, deps?: { ler?: (p: ProvedorInterno) => Promise<unknown> }): Promise<DescobertaEndpoint>`
  - `DescobertaEndpoint = { baseUrl; autenticacao: TipoAutenticacao; formato: 'openai' | 'anthropic'; caminhoModelos: '/models' | '/v1/models'; caminhoGeracao: '/chat/completions' | '/v1/messages'; modelos: ModeloAdministrativo[]; semCriptografia: boolean }`
  - `conectarEndpointProprio(entrada: { nome?: string; baseUrl: string; chave: string; liberados: string[] }, deps?): Promise<{ provedor: ProvedorAdministrativo }>`
- Modify: `server/providers.ts` — exportar `lerModelosBrutos(provedor)`; `cabecalhos` manda `anthropic-version` também para `personalizado` com `x-api-key`.
- Modify: `server/index.ts` — as duas rotas sob `/api/administracao/endpoint-proprio`.
- Test: OpenAI em `/models` com bearer; 401 no bearer e Anthropic em `/v1/models` com x-api-key; tudo 401 → `ErroHttp` 401; nada achado → 502 citando os dois endereços; sem chave → só `nenhuma`; conectar grava `personalizado` com liberados e padrão; mesmo endereço atualiza; liberado fora da lista → 400; resposta sem chave.

### Task 3: tela

- Modify: `src/lib/api.ts` — `descobrirEndpoint(baseUrl, chave)` e `conectarEndpoint({ nome, baseUrl, chave, liberados })`.
- Create: `src/components/conectar/AbaEndpointProprio.tsx`; Modify: `src/components/Conectar.tsx` (aba `endpoint`).
- Test: `tests/conectar-tela.test.tsx` — buscar mostra formato e modelos; `http` mostra o aviso; trocar o endereço limpa a descoberta; conectar manda os marcados e limpa a chave.

### Task 4: docs e verificação

- Modify: `README.md` e `docs/provedores.md` (endpoint próprio). `npm run verificar` verde. Roteiro headless com o modelo falso como endpoint próprio.
