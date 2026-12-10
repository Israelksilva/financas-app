import type { Request, Response, NextFunction } from 'express';

/**
 * Limitador simples em memória (janela fixa por IP). Suficiente para uma única
 * instância — que é o caso aqui, já que o SQLite fica num volume local.
 */
export function rateLimit({ windowMs, max }: { windowMs: number; max: number }) {
  const hits = new Map<string, { count: number; reset: number }>();

  setInterval(() => {
    const now = Date.now();
    for (const [ip, h] of hits) if (h.reset <= now) hits.delete(ip);
  }, windowMs).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'OPTIONS') return next();
    const ip = req.ip ?? 'unknown';
    const now = Date.now();
    const h = hits.get(ip);
    if (!h || h.reset <= now) {
      hits.set(ip, { count: 1, reset: now + windowMs });
      return next();
    }
    if (++h.count > max) {
      res.setHeader('Retry-After', Math.ceil((h.reset - now) / 1000));
      return res.status(429).json({ error: 'Muitas tentativas. Tente novamente em alguns minutos.' });
    }
    next();
  };
}
