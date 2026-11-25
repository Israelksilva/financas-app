import type { Request, Response } from 'express';
import { z } from 'zod';
import { db } from './db.ts';
import type { AuthRequest } from './auth.ts';

export const uid = (req: Request) => (req as AuthRequest).userId;
export const monthRe = /^\d{4}-(0[1-9]|1[0-2])$/;
export const dateRe = /^\d{4}-\d{2}-\d{2}$/;
export const currentMonth = () => new Date().toISOString().slice(0, 7);

export function parse<T>(schema: z.ZodType<T>, data: unknown, res: Response): T | null {
  const r = schema.safeParse(data);
  if (!r.success) {
    res.status(400).json({ error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    return null;
  }
  return r.data;
}

export function ensureCategory(userId: number, categoryId: number | null | undefined, res: Response) {
  if (categoryId == null) return true;
  if (db.prepare('SELECT 1 FROM categories WHERE id = ? AND user_id = ?').get(categoryId, userId)) return true;
  res.status(400).json({ error: 'Categoria inválida' });
  return false;
}

export function ensureAccount(userId: number, accountId: number, res: Response) {
  if (db.prepare('SELECT 1 FROM accounts WHERE id = ? AND user_id = ?').get(accountId, userId)) return true;
  res.status(400).json({ error: 'Conta inválida' });
  return false;
}

/* ───────────── Datas ───────────── */

const pad = (n: number) => String(n).padStart(2, '0');

export function addMonths(ym: string, delta: number) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** Dia `day` do mês `ym`, limitado ao último dia do mês. */
export function dayIn(ym: string, day: number) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ym}-${pad(Math.min(day, last))}`;
}

export function addDays(date: string, delta: number) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}
