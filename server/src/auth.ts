import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';

const DEV_SECRET = 'dev-secret-troque-em-producao';
const SECRET = process.env.JWT_SECRET ?? DEV_SECRET;

// Em produção, recusa subir sem um segredo de verdade (tokens seriam forjáveis).
if (process.env.NODE_ENV === 'production' && (SECRET === DEV_SECRET || SECRET.length < 32)) {
  console.error('JWT_SECRET ausente ou fraco. Defina um valor aleatório com 32+ caracteres (ex.: openssl rand -hex 32).');
  process.exit(1);
}

export function signToken(userId: number) {
  return jwt.sign({ sub: String(userId) }, SECRET, { expiresIn: '7d' });
}

export interface AuthRequest extends Request {
  userId: number;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Não autenticado' });
  try {
    const payload = jwt.verify(token, SECRET) as { sub: string };
    (req as AuthRequest).userId = Number(payload.sub);
    next();
  } catch {
    res.status(401).json({ error: 'Token inválido ou expirado' });
  }
}
