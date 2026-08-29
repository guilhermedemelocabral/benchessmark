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

/** Guarda o que foi digitado. A validação real é no servidor (`TOKEN_ADMINISTRATIVO`). */
export function autenticarAdmin(senha: string): boolean {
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
