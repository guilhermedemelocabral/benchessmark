import { ErroHttp } from './limite';

/** Troca do código por uma chave. Doc: https://openrouter.ai/docs/guides/overview/auth/oauth (passo 2). */
const ENDERECO_TROCA = 'https://openrouter.ai/api/v1/auth/keys';
const TEMPO_LIMITE_MS = 15_000;
/** Alfabeto do `code_verifier` do RFC 7636 (caracteres "não reservados"); o código da OpenRouter chega pela mesma barra de endereços. */
const CARACTERES_VALIDOS = /^[A-Za-z0-9._~-]+$/;

const MENSAGEM_CODIGO_RECUSADO = 'A OpenRouter recusou o código. Recomece a conexão.';
const MENSAGEM_FALHA = 'Não foi possível trocar o código com a OpenRouter agora. Tente de novo.';

function conferir(valor: unknown, nome: string): string {
  if (typeof valor !== 'string' || !CARACTERES_VALIDOS.test(valor)) {
    throw new ErroHttp(400, `${nome} vazio ou com caractere inválido. Recomece a conexão.`);
  }
  return valor;
}

/**
 * Troca o código da volta da OpenRouter (PKCE) pela chave de API do dono. Devolve a chave; quem chama a grava com `conectarComChave`.
 * O pedido sai do servidor para um endereço fixo em https, então usa `fetch` direto (sem `fetchProtegido`). Nada do que a OpenRouter
 * responde entra nas mensagens de erro: o corpo pode trazer o código ou a chave.
 */
export async function trocarCodigoOpenRouter(code: string, codeVerifier: string, deps: { fetch?: typeof fetch } = {}): Promise<string> {
  const codigo = conferir(code, 'Código');
  const verifier = conferir(codeVerifier, 'Verificador');
  const buscar = deps.fetch ?? fetch;

  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS);
  try {
    const resposta = await buscar(ENDERECO_TROCA, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: codigo, code_verifier: verifier, code_challenge_method: 'S256' }),
      // O corpo leva o código e o verifier: nenhum redirecionamento leva isso para outro lugar.
      redirect: 'error',
      signal: controle.signal
    });
    // Código errado, vencido (10 min) ou verifier que não bate: a doc responde 403.
    if (resposta.status === 403) throw new ErroHttp(401, MENSAGEM_CODIGO_RECUSADO);
    if (!resposta.ok) throw new ErroHttp(502, MENSAGEM_FALHA);
    const dados: unknown = await resposta.json();
    const chave = dados && typeof dados === 'object' ? (dados as { key?: unknown }).key : undefined;
    if (typeof chave !== 'string' || !chave) throw new ErroHttp(502, MENSAGEM_FALHA);
    return chave;
  } catch (erro) {
    if (erro instanceof ErroHttp) throw erro;
    throw new ErroHttp(502, MENSAGEM_FALHA);
  } finally {
    clearTimeout(timer);
  }
}
