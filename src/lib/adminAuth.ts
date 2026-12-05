/** Sessão do portal de administração (laboratório de IA). */
const CHAVE_SESSAO = 'xadrez-admin-sessao';
const CHAVE_TOKEN = 'xadrez-admin-token';

export function adminAutenticado(): boolean {
  try {
    return sessionStorage.getItem(CHAVE_SESSAO) === '1';
  } catch {
    return false;
  }
}

/** Guarda o token já aceito pelo servidor. Só `validarTokenAdmin` chama. */
function guardarSessao(senha: string): boolean {
  const valor = senha.trim();
  if (!valor) return false;
  try {
    sessionStorage.setItem(CHAVE_SESSAO, '1');
    sessionStorage.setItem(CHAVE_TOKEN, valor);
  } catch {
    /* ignore */
  }
  return true;
}

export function sairAdmin(): void {
  try {
    sessionStorage.removeItem(CHAVE_SESSAO);
    sessionStorage.removeItem(CHAVE_TOKEN);
  } catch {
    /* ignore */
  }
}

export function tokenAdmin(): string | null {
  try {
    if (!adminAutenticado()) return null;
    return sessionStorage.getItem(CHAVE_TOKEN);
  } catch {
    return null;
  }
}

/** `aceito`: o servidor respondeu 200. `recusado`: 403 ou campo vazio. `sem-servidor`: rede caiu ou outro status. */
export type ResultadoToken = 'aceito' | 'recusado' | 'sem-servidor';

/** Textos comuns às telas que pedem o token. */
export const MENSAGEM_TOKEN_RECUSADO = 'O servidor recusou esse token. Confira o valor de TOKEN_ADMINISTRATIVO no .env.';
export const MENSAGEM_TOKEN_SEM_SERVIDOR = 'Não foi possível falar com o servidor para conferir o token. Tente de novo.';

export function mensagemDoToken(resultado: Exclude<ResultadoToken, 'aceito'>): string {
  return resultado === 'recusado' ? MENSAGEM_TOKEN_RECUSADO : MENSAGEM_TOKEN_SEM_SERVIDOR;
}

/**
 * Confere o token no servidor antes de guardá-lo: `GET /api/administracao/provedores` com o cabeçalho.
 * Só grava a sessão com 200. Com 403 (token errado) apaga o que houver; falha de rede ou outro status não muda nada.
 */
export async function validarTokenAdmin(token: string): Promise<ResultadoToken> {
  const valor = token.trim();
  if (!valor) return 'recusado';
  let resposta: Response;
  try {
    resposta = await fetch('/api/administracao/provedores', { headers: { 'x-token-administrativo': valor } });
  } catch {
    return 'sem-servidor';
  }
  if (resposta.status === 403) {
    sairAdmin();
    return 'recusado';
  }
  if (resposta.status !== 200) return 'sem-servidor';
  return guardarSessao(valor) ? 'aceito' : 'sem-servidor';
}
