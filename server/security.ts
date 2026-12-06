import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { TipoProvedor } from '../src/types';

function loopback(host: string): boolean {
  const normalizado = host.replace(/^\[|\]$/g, '').toLowerCase();
  return normalizado === 'localhost' || normalizado === '127.0.0.1' || normalizado === '::1' || normalizado.startsWith('127.');
}

function privado(ip: string): boolean {
  if (ip === '::1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const partes = ip.split('.').map(Number);
  if (partes.length === 4 && partes[0] === 172 && partes[1] >= 16 && partes[1] <= 31) return true;
  const minusculo = ip.toLowerCase();
  return ip.startsWith('169.254.') || minusculo.startsWith('fc') || minusculo.startsWith('fd') || minusculo.startsWith('fe80:') || ip === '0.0.0.0';
}

/** `::ffff:a.b.c.d` (IPv4 mapeado em IPv6) vira `a.b.c.d`; o resto só perde colchetes e caixa alta. */
function semMapeamento(ip: string): string {
  const normalizado = ip.replace(/^\[|\]$/g, '').toLowerCase();
  const mapeado = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(normalizado);
  if (mapeado) return mapeado[1];
  // O WHATWG URL reescreve `::ffff:169.254.169.254` como `::ffff:a9fe:a9fe`.
  const hexa = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalizado);
  if (hexa) {
    const [alto, baixo] = [parseInt(hexa[1], 16), parseInt(hexa[2], 16)];
    return [alto >> 8, alto & 255, baixo >> 8, baixo & 255].join('.');
  }
  return normalizado;
}

/**
 * Bloqueado para qualquer tipo, inclusive o endpoint próprio: link-local (onde moram os metadados de nuvem, 169.254.169.254),
 * o endereço "qualquer" e o metadado IPv6 da AWS.
 */
function sempreBloqueado(ip: string): boolean {
  const n = semMapeamento(ip);
  if (n.startsWith('169.254.') || n === '0.0.0.0' || n === '::' || n === 'fd00:ec2::254') return true;
  return /^fe[89ab][0-9a-f]:/.test(n);
}

export async function validarEndereco(valor: string, tipo: TipoProvedor): Promise<URL> {
  let url: URL;
  try { url = new URL(valor); } catch { throw new Error('O endereço da API não é válido.'); }
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('O protocolo do endereço não é permitido.');
  if (url.username || url.password) throw new Error('Não coloque credenciais no endereço da API.');
  if (url.hostname === 'metadata.google.internal' || sempreBloqueado(url.hostname)) throw new Error('Esse endereço foi bloqueado por segurança.');
  // Endpoint próprio: o dono (único que configura) pode usar http e a rede dele; a tela avisa que a chave vai sem criptografia.
  const proprio = tipo === 'personalizado';
  if (url.protocol === 'http:' && !loopback(url.hostname) && !proprio) throw new Error('Endereços remotos precisam usar HTTPS.');
  if (loopback(url.hostname)) {
    if (tipo !== 'llamacpp' && !proprio) throw new Error('Somente provedores locais ou personalizados podem usar o endereço local.');
    return url;
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let enderecos: Array<{ address: string }>;
  try {
    enderecos = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  } catch {
    throw new Error('Não foi possível resolver o endereço do provedor.');
  }
  if (enderecos.some(item => sempreBloqueado(item.address))) throw new Error('Esse endereço foi bloqueado por segurança.');
  if (!proprio && enderecos.some(item => privado(semMapeamento(item.address)))) throw new Error('O endereço aponta para uma rede privada não autorizada.');
  return url;
}

export function juntarUrl(base: string, caminho: string): string {
  const baseNormalizada = base.replace(/\/+$/, '');
  let caminhoNormalizado = (caminho || '').trim();
  if (/^https?:\/\//i.test(caminhoNormalizado)) return caminhoNormalizado;
  if (!caminhoNormalizado.startsWith('/')) caminhoNormalizado = `/${caminhoNormalizado}`;
  if (baseNormalizada.endsWith('/v1') && caminhoNormalizado.startsWith('/v1/')) caminhoNormalizado = caminhoNormalizado.slice(3);
  return `${baseNormalizada}${caminhoNormalizado}`;
}

interface OpcoesFetchProtegido {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  tipo: TipoProvedor;
  maximoBytes?: number;
  redirecionamentos?: number;
  sinal?: AbortSignal;
}

const CABECALHOS_DE_CREDENCIAL = new Set(['authorization', 'x-api-key', 'x-goog-api-key', 'api-key', 'cookie']);

/** Cópia dos cabeçalhos sem os que carregam chave ou sessão. */
function semCredenciais(headers: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!headers) return headers;
  return Object.fromEntries(Object.entries(headers).filter(([nome]) => !CABECALHOS_DE_CREDENCIAL.has(nome.toLowerCase())));
}

export async function fetchProtegido(endereco: string, opcoes: OpcoesFetchProtegido): Promise<{ status: number; dados: unknown }> {
  const maximo = opcoes.maximoBytes ?? Number(process.env.TAMANHO_MAXIMO_RESPOSTA_BYTES || 1_048_576);
  const maximoRedirecionamentos = opcoes.redirecionamentos ?? Number(process.env.REDIRECIONAMENTOS_MAXIMOS || 2);
  let atual = await validarEndereco(endereco, opcoes.tipo);
  let headers = opcoes.headers;

  for (let tentativa = 0; tentativa <= maximoRedirecionamentos; tentativa += 1) {
    if (opcoes.sinal?.aborted) throw new Error('A solicitação foi cancelada.');
    const controle = new AbortController();
    let expirou = false;
    const cancelarExternamente = () => controle.abort();
    opcoes.sinal?.addEventListener('abort', cancelarExternamente, { once: true });
    const timer = setTimeout(() => { expirou = true; controle.abort(); }, opcoes.timeoutMs);
    let resposta: Response;
    try {
      resposta = await fetch(atual, {
        method: opcoes.method ?? 'GET',
        headers,
        body: opcoes.body,
        signal: controle.signal,
        redirect: 'manual'
      });
    } catch (erro) {
      if (erro instanceof Error && erro.name === 'AbortError') {
        if (opcoes.sinal?.aborted) throw new Error('A solicitação foi cancelada.');
        if (expirou) throw new Error('O provedor demorou demais para responder.');
      }
      throw new Error('Não foi possível acessar o provedor.');
    } finally {
      clearTimeout(timer);
      opcoes.sinal?.removeEventListener('abort', cancelarExternamente);
    }

    if ([301, 302, 303, 307, 308].includes(resposta.status)) {
      const destino = resposta.headers.get('location');
      if (!destino || tentativa === maximoRedirecionamentos) throw new Error('O provedor redirecionou a solicitação além do limite permitido.');
      const proximo = await validarEndereco(new URL(destino, atual).toString(), opcoes.tipo);
      // A chave vai nos cabeçalhos: um redirecionamento não pode tirar a criptografia nem levá-la a outro endereço.
      if (atual.protocol === 'https:' && proximo.protocol === 'http:') throw new Error('O provedor redirecionou de https para http; a chave não foi enviada.');
      if (proximo.origin !== atual.origin) headers = semCredenciais(headers);
      atual = proximo;
      continue;
    }

    const tamanho = Number(resposta.headers.get('content-length') || 0);
    if (tamanho > maximo) throw new Error('A resposta do provedor é maior que o limite permitido.');
    const buffer = Buffer.from(await resposta.arrayBuffer());
    if (buffer.length > maximo) throw new Error('A resposta do provedor é maior que o limite permitido.');
    let dados: unknown;
    try { dados = buffer.length ? JSON.parse(buffer.toString('utf8')) : {}; }
    catch { dados = { texto: buffer.toString('utf8') }; }
    return { status: resposta.status, dados };
  }

  throw new Error('Não foi possível concluir o redirecionamento.');
}
