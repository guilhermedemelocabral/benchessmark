import { Chess } from 'chess.js';
import { createHash, randomUUID } from 'node:crypto';

const TIMEOUT_PRESENCA_MS = 25_000;
const MAX_NOME = 40;
const MAX_CHAT = 80;
const MAX_CHAT_TEXTO = 280;

export type StatusPresenca = 'sala' | 'ocupado' | 'em-partida';

export interface PresencaPublica {
  id: string;
  nome: string;
  status: StatusPresenca;
  desde: number;
  ultimoPing: number;
}

interface PresencaInterna extends PresencaPublica {
  desafioPendenteId?: string;
  partidaId?: string;
}

export interface ChatMensagem {
  id: string;
  autorId: string;
  autorNome: string;
  texto: string;
  em: number;
}

export interface DesafioPublico {
  id: string;
  deId: string;
  deNome: string;
  paraId: string;
  paraNome: string;
  /** Desafiante marcou para permitir espectadores. */
  permitirEspectadores: boolean;
  criadoEm: number;
}

export interface PartidaOnlinePublica {
  id: string;
  brancasId: string;
  pretasId: string;
  nomeBrancas: string;
  nomePretas: string;
  fen: string;
  pgn: string;
  turno: 'w' | 'b';
  status: 'ativa' | 'terminada';
  resultado?: string;
  vencedor?: 'w' | 'b' | null;
  ultimoLance?: { de: string; para: string; san?: string };
  atualizadaEm: number;
  /** Ambos os jogadores marcaram a opção — outros na sala podem assistir. */
  permitirEspectadores: boolean;
  /** Mensagens do chat (só jogadores enviam). */
  chat: ChatMensagem[];
}

/** Resumo na lista da sala (sem chat/pgn completo). */
export interface PartidaPublicaResumo {
  id: string;
  nomeBrancas: string;
  nomePretas: string;
  status: 'ativa' | 'terminada';
  turno: 'w' | 'b';
  atualizadaEm: number;
  lances: number;
}

type PartidaInterna = PartidaOnlinePublica & { jogo: Chess };

const presencas = new Map<string, PresencaInterna>();
const desafios = new Map<string, DesafioPublico>();
const partidas = new Map<string, PartidaInterna>();

function limparNome(nome: string): string {
  return nome.trim().replace(/\s+/g, ' ').slice(0, MAX_NOME);
}

function limparAusentes(agora = Date.now()): void {
  for (const [id, p] of presencas) {
    if (agora - p.ultimoPing > TIMEOUT_PRESENCA_MS) {
      if (p.partidaId) {
        const part = partidas.get(p.partidaId);
        if (part && part.status === 'ativa') {
          part.status = 'terminada';
          part.resultado = 'Desconexão';
          part.vencedor = null;
          part.atualizadaEm = agora;
          liberarJogadoresDaPartida(part);
        }
      }
      if (p.desafioPendenteId) desafios.delete(p.desafioPendenteId);
      presencas.delete(id);
    }
  }
  for (const [id, d] of desafios) {
    if (agora - d.criadoEm > 60_000) desafios.delete(id);
  }
  // Partidas terminadas antigas
  for (const [id, part] of partidas) {
    if (part.status === 'terminada' && agora - part.atualizadaEm > 30 * 60_000) {
      partidas.delete(id);
    }
  }
}

/**
 * O id que o navegador guarda é a credencial (segredo) e nunca sai do servidor.
 * Para os outros jogadores e espectadores só vai este id público, derivado dele.
 */
export function idPublicoSala(segredo: string): string {
  return `j_${createHash('sha256').update(segredo).digest('hex').slice(0, 24)}`;
}

function segredoPorIdPublico(idPublico: string): string | undefined {
  for (const segredo of presencas.keys()) if (idPublicoSala(segredo) === idPublico) return segredo;
  return undefined;
}

function publicoDesafio(d: DesafioPublico): DesafioPublico {
  return { ...d, deId: idPublicoSala(d.deId), paraId: idPublicoSala(d.paraId) };
}

function ehJogador(part: PartidaOnlinePublica, clienteId: string): boolean {
  return clienteId === part.brancasId || clienteId === part.pretasId;
}

export function entrarSala(
  nomeBruto: string,
  clienteId?: string
): { cliente: PresencaPublica; segredo: string; sala: PresencaPublica[] } {
  limparAusentes();
  const nome = limparNome(nomeBruto);
  if (nome.length < 2) throw new Error('Informe um nome com pelo menos 2 caracteres.');
  const id = clienteId && clienteId.length >= 16 ? clienteId : randomUUID();
  const agora = Date.now();
  const anterior = presencas.get(id);
  const presenca: PresencaInterna = {
    id,
    nome,
    status: anterior?.status === 'em-partida' && anterior.partidaId ? 'em-partida' : 'sala',
    desde: anterior?.desde ?? agora,
    ultimoPing: agora,
    desafioPendenteId: anterior?.desafioPendenteId,
    partidaId: anterior?.partidaId
  };
  if (presenca.status !== 'em-partida') {
    presenca.status = 'sala';
    presenca.partidaId = undefined;
  }
  presencas.set(id, presenca);
  return { cliente: publicoPresenca(presenca), segredo: id, sala: listarSala() };
}

export function pingSala(clienteId: string): {
  cliente: PresencaPublica;
  sala: PresencaPublica[];
  desafios: DesafioPublico[];
  partida?: PartidaOnlinePublica;
  partidasPublicas: PartidaPublicaResumo[];
} {
  limparAusentes();
  const p = presencas.get(clienteId);
  if (!p) throw new Error('Você não está na sala. Entre novamente.');
  p.ultimoPing = Date.now();
  const desafiosParaMim = [...desafios.values()].filter((d) => d.paraId === clienteId || d.deId === clienteId);
  let partida: PartidaOnlinePublica | undefined;
  if (p.partidaId) {
    const intern = partidas.get(p.partidaId);
    if (intern) partida = publicoPartida(intern, { incluirChat: true });
  }
  return {
    cliente: publicoPresenca(p),
    sala: listarSala(),
    desafios: desafiosParaMim.map(publicoDesafio),
    partida,
    partidasPublicas: listarPartidasPublicas()
  };
}

export function sairSala(clienteId: string): void {
  const p = presencas.get(clienteId);
  if (!p) return;
  if (p.desafioPendenteId) desafios.delete(p.desafioPendenteId);
  for (const [id, d] of desafios) {
    if (d.deId === clienteId || d.paraId === clienteId) desafios.delete(id);
  }
  presencas.delete(clienteId);
}

export function listarSala(): PresencaPublica[] {
  limparAusentes();
  return [...presencas.values()]
    .filter((p) => p.status === 'sala' || p.status === 'ocupado')
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt'))
    .map(publicoPresenca);
}

export function listarPartidasPublicas(): PartidaPublicaResumo[] {
  limparAusentes();
  return [...partidas.values()]
    .filter((p) => p.permitirEspectadores && p.status === 'ativa')
    .sort((a, b) => b.atualizadaEm - a.atualizadaEm)
    .map((p) => ({
      id: p.id,
      nomeBrancas: p.nomeBrancas,
      nomePretas: p.nomePretas,
      status: p.status,
      turno: p.turno,
      atualizadaEm: p.atualizadaEm,
      lances: Math.max(0, p.jogo.history().length)
    }));
}

export function desafiar(deId: string, paraIdPublico: string, permitirEspectadores = false): DesafioPublico {
  limparAusentes();
  const paraId = segredoPorIdPublico(paraIdPublico);
  if (!paraId) throw new Error('Um dos jogadores não está na sala.');
  if (deId === paraId) throw new Error('Não é possível desafiar a si mesmo.');
  const de = presencas.get(deId);
  const para = presencas.get(paraId);
  if (!de || !para) throw new Error('Um dos jogadores não está na sala.');
  if (de.status !== 'sala' || para.status !== 'sala') throw new Error('Os dois precisam estar livres na sala.');
  for (const [id, d] of desafios) {
    if (d.deId === deId) desafios.delete(id);
  }
  const desafio: DesafioPublico = {
    id: randomUUID(),
    deId,
    deNome: de.nome,
    paraId,
    paraNome: para.nome,
    permitirEspectadores: Boolean(permitirEspectadores),
    criadoEm: Date.now()
  };
  desafios.set(desafio.id, desafio);
  de.status = 'ocupado';
  de.desafioPendenteId = desafio.id;
  para.status = 'ocupado';
  para.desafioPendenteId = desafio.id;
  return publicoDesafio(desafio);
}

export function responderDesafio(
  clienteId: string,
  desafioId: string,
  aceitar: boolean,
  permitirEspectadores = false
): { recusado?: boolean; partida?: PartidaOnlinePublica } {
  limparAusentes();
  const desafio = desafios.get(desafioId);
  if (!desafio) throw new Error('Desafio não encontrado ou expirou.');
  if (desafio.paraId !== clienteId && desafio.deId !== clienteId) throw new Error('Este desafio não é seu.');
  const de = presencas.get(desafio.deId);
  const para = presencas.get(desafio.paraId);
  desafios.delete(desafioId);
  if (de) {
    de.desafioPendenteId = undefined;
    if (de.status === 'ocupado') de.status = 'sala';
  }
  if (para) {
    para.desafioPendenteId = undefined;
    if (para.status === 'ocupado') para.status = 'sala';
  }
  if (!aceitar || desafio.deId === clienteId) {
    return { recusado: true };
  }
  if (!de || !para) throw new Error('Um dos jogadores saiu da sala.');
  // Só fica pública se DESAFIANTE e ACEITANTE marcaram a opção.
  const aberta = Boolean(desafio.permitirEspectadores) && Boolean(permitirEspectadores);
  const deBrancas = Math.random() >= 0.5;
  const brancas = deBrancas ? de : para;
  const pretas = deBrancas ? para : de;
  const jogo = new Chess();
  const id = randomUUID();
  const partida: PartidaInterna = {
    id,
    brancasId: brancas.id,
    pretasId: pretas.id,
    nomeBrancas: brancas.nome,
    nomePretas: pretas.nome,
    fen: jogo.fen(),
    pgn: '',
    turno: 'w',
    status: 'ativa',
    atualizadaEm: Date.now(),
    permitirEspectadores: aberta,
    chat: [],
    jogo
  };
  partidas.set(id, partida);
  brancas.status = 'em-partida';
  pretas.status = 'em-partida';
  brancas.partidaId = id;
  pretas.partidaId = id;
  return { partida: publicoPartida(partida, { incluirChat: true }) };
}

export function obterPartida(id: string, clienteId?: string): PartidaOnlinePublica | null {
  limparAusentes();
  const p = partidas.get(id);
  if (!p) return null;
  const jogador = clienteId ? ehJogador(p, clienteId) : false;
  if (!p.permitirEspectadores && !jogador) {
    throw new Error('Esta partida é privada.');
  }
  return publicoPartida(p, { incluirChat: jogador });
}

export function jogarOnline(
  partidaId: string,
  clienteId: string,
  de: string,
  para: string,
  promocao?: string
): PartidaOnlinePublica {
  limparAusentes();
  const part = partidas.get(partidaId);
  if (!part || part.status !== 'ativa') throw new Error('Partida não está ativa.');
  const cor: 'w' | 'b' = part.turno;
  const dono = cor === 'w' ? part.brancasId : part.pretasId;
  if (dono !== clienteId) throw new Error('Não é a sua vez.');
  let movimento;
  try {
    movimento = part.jogo.move({
      from: de as never,
      to: para as never,
      promotion: (promocao as 'q' | 'r' | 'b' | 'n') || undefined
    });
  } catch {
    throw new Error('Lance ilegal.');
  }
  if (!movimento) throw new Error('Lance ilegal.');
  part.fen = part.jogo.fen();
  part.pgn = part.jogo.pgn({ maxWidth: 80, newline: '\n' });
  part.turno = part.jogo.turn();
  part.ultimoLance = { de: movimento.from, para: movimento.to, san: movimento.san };
  part.atualizadaEm = Date.now();
  if (part.jogo.isGameOver()) {
    part.status = 'terminada';
    if (part.jogo.isCheckmate()) {
      part.vencedor = part.jogo.turn() === 'w' ? 'b' : 'w';
      part.resultado = 'Xeque-mate';
    } else {
      part.vencedor = null;
      part.resultado = part.jogo.isStalemate()
        ? 'Afogamento'
        : part.jogo.isThreefoldRepetition()
          ? 'Repetição'
          : part.jogo.isInsufficientMaterial()
            ? 'Material insuficiente'
            : 'Empate';
    }
    liberarJogadoresDaPartida(part);
  }
  return publicoPartida(part, { incluirChat: true });
}

export function abandonarPartida(partidaId: string, clienteId: string): PartidaOnlinePublica {
  const part = partidas.get(partidaId);
  if (!part) throw new Error('Partida não encontrada.');
  if (part.status !== 'ativa') return publicoPartida(part, { incluirChat: ehJogador(part, clienteId) });
  if (clienteId !== part.brancasId && clienteId !== part.pretasId) throw new Error('Você não está nesta partida.');
  part.status = 'terminada';
  part.resultado = 'Desistência';
  part.vencedor = clienteId === part.brancasId ? 'b' : 'w';
  part.atualizadaEm = Date.now();
  liberarJogadoresDaPartida(part);
  return publicoPartida(part, { incluirChat: true });
}

export function enviarChat(partidaId: string, clienteId: string, textoBruto: string): PartidaOnlinePublica {
  limparAusentes();
  const part = partidas.get(partidaId);
  if (!part) throw new Error('Partida não encontrada.');
  if (!ehJogador(part, clienteId)) throw new Error('Só os dois jogadores podem usar o chat.');
  const presenca = presencas.get(clienteId);
  const nome =
    clienteId === part.brancasId ? part.nomeBrancas : clienteId === part.pretasId ? part.nomePretas : presenca?.nome || 'Jogador';
  const texto = textoBruto.trim().replace(/\s+/g, ' ').slice(0, MAX_CHAT_TEXTO);
  if (texto.length < 1) throw new Error('Mensagem vazia.');
  const msg: ChatMensagem = {
    id: randomUUID(),
    autorId: clienteId,
    autorNome: nome,
    texto,
    em: Date.now()
  };
  part.chat = [...part.chat, msg].slice(-MAX_CHAT);
  part.atualizadaEm = Date.now();
  return publicoPartida(part, { incluirChat: true });
}

function liberarJogadoresDaPartida(part: PartidaOnlinePublica): void {
  for (const id of [part.brancasId, part.pretasId]) {
    const p = presencas.get(id);
    if (p) {
      p.status = 'sala';
      p.partidaId = undefined;
      p.desafioPendenteId = undefined;
    }
  }
}

function publicoPresenca(p: PresencaInterna): PresencaPublica {
  return { id: idPublicoSala(p.id), nome: p.nome, status: p.status, desde: p.desde, ultimoPing: p.ultimoPing };
}

function publicoPartida(
  p: PartidaInterna,
  opts?: { incluirChat?: boolean }
): PartidaOnlinePublica {
  return {
    id: p.id,
    brancasId: idPublicoSala(p.brancasId),
    pretasId: idPublicoSala(p.pretasId),
    nomeBrancas: p.nomeBrancas,
    nomePretas: p.nomePretas,
    fen: p.fen,
    pgn: p.pgn,
    turno: p.turno,
    status: p.status,
    resultado: p.resultado,
    vencedor: p.vencedor,
    ultimoLance: p.ultimoLance,
    atualizadaEm: p.atualizadaEm,
    permitirEspectadores: p.permitirEspectadores,
    chat: opts?.incluirChat ? (p.chat ?? []).map((m) => ({ ...m, autorId: idPublicoSala(m.autorId) })) : []
  };
}
