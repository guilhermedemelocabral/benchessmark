/**
 * PKCE da conexão com a OpenRouter, no navegador. Doc: https://openrouter.ai/docs/guides/overview/auth/oauth
 * O verifier fica só na sessionStorage da aba e nunca entra em URL; a chave que a troca devolve nem passa pelo navegador.
 */

const CHAVE_SESSAO = 'xeque-regio:openrouter-pkce';
const ENDERECO_AUTORIZACAO = 'https://openrouter.ai/auth';
const CAMINHO_VOLTA = '/conectar/openrouter';

function base64url(bytes: Uint8Array): string {
  let binario = '';
  for (const byte of bytes) binario += String.fromCharCode(byte);
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 32 bytes aleatórios em base64url (43 caracteres, dentro do alfabeto do RFC 7636). */
export function gerarVerifier(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** `code_challenge` do método S256: base64url do SHA-256 do verifier. */
export async function desafioS256(verifier: string): Promise<string> {
  const resumo = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(resumo));
}

export interface OpcoesAutorizacao {
  /** Origem do site (`https://host`), sem barra final; a volta é `<origem>/conectar/openrouter`. */
  origem: string;
  desafio: string;
  state: string;
  /** Limite de crédito da chave, em US$; `null` deixa sem limite. */
  limiteUsd: number | null;
  /** `never`, `30-days`… (valores da doc da OpenRouter). */
  expiracao: string;
  host: string;
}

/** Endereço da tela de autorização da OpenRouter. Sem o verifier: só o desafio (o hash) sai do navegador. */
export function urlAutorizacao(o: OpcoesAutorizacao): string {
  const parametros = new URLSearchParams({
    callback_url: `${o.origem}${CAMINHO_VOLTA}`,
    code_challenge: o.desafio,
    code_challenge_method: 'S256',
    state: o.state,
    expiration: o.expiracao,
    key_label: `Xeque Régio · ${o.host}`
  });
  if (o.limiteUsd !== null) parametros.set('limit', String(o.limiteUsd));
  // URLSearchParams escreve o espaço como "+"; %20 vale em qualquer leitor de consulta.
  return `${ENDERECO_AUTORIZACAO}?${parametros.toString().replace(/\+/g, '%20')}`;
}

export interface DadosPkce {
  verifier: string;
  state: string;
}

export function guardarPkce(dados: DadosPkce): void {
  sessionStorage.setItem(CHAVE_SESSAO, JSON.stringify({ verifier: dados.verifier, state: dados.state }));
}

/** O que `guardarPkce` salvou nesta aba, ou `null` se não há nada (ou está incompleto): a volta sem verifier não pode trocar o código. */
export function lerPkce(): DadosPkce | null {
  try {
    const bruto = sessionStorage.getItem(CHAVE_SESSAO);
    if (!bruto) return null;
    const dados: unknown = JSON.parse(bruto);
    if (!dados || typeof dados !== 'object') return null;
    const { verifier, state } = dados as Partial<DadosPkce>;
    if (typeof verifier !== 'string' || !verifier || typeof state !== 'string' || !state) return null;
    return { verifier, state };
  } catch {
    return null;
  }
}

export function limparPkce(): void {
  sessionStorage.removeItem(CHAVE_SESSAO);
}
