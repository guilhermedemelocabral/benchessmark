import type { NextFunction, Request, Response } from 'express';

/** Erro com status HTTP próprio (o tratador de erros respeita `status`). */
export class ErroHttp extends Error {
  constructor(public readonly status: number, mensagem: string) {
    super(mensagem);
  }
}

interface Janela {
  inicio: number;
  usados: number;
}

export interface OpcoesLimite {
  /** Pedidos aceitos por janela, por endereço. */
  maximo: number;
  janelaMs?: number;
  /** Pedidos que não contam (ex.: feitos neste computador). */
  isentar?: (req: Request) => boolean;
}

/**
 * Limite simples em memória por endereço IP, em janela fixa.
 * Atrás de nginx, ligue CONFIAR_PROXY=true para o IP real vir do X-Forwarded-For.
 */
export function limitarPorIp({ maximo, janelaMs = 60_000, isentar }: OpcoesLimite) {
  const janelas = new Map<string, Janela>();
  return (req: Request, res: Response, next: NextFunction) => {
    if (isentar?.(req)) return next();
    const agora = Date.now();
    if (janelas.size > 10_000) {
      for (const [ip, j] of janelas) if (agora - j.inicio >= janelaMs) janelas.delete(ip);
    }
    const chave = req.ip || req.socket.remoteAddress || 'desconhecido';
    let janela = janelas.get(chave);
    if (!janela || agora - janela.inicio >= janelaMs) {
      janela = { inicio: agora, usados: 0 };
      janelas.set(chave, janela);
    }
    janela.usados += 1;
    if (janela.usados > maximo) {
      const esperaS = Math.ceil((janela.inicio + janelaMs - agora) / 1000);
      res.setHeader('Retry-After', String(esperaS));
      return res.status(429).json({ mensagem: `Muitos pedidos. Tente de novo em ${esperaS} s.` });
    }
    next();
  };
}
