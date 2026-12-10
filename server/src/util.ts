import type { Request, Response } from 'express';
import { z } from 'zod';
import { db, todayISO, toCents } from './db.ts';
import type { AuthRequest } from './auth.ts';

export const uid = (req: Request) => (req as AuthRequest).userId;
export const monthRe = /^\d{4}-(0[1-9]|1[0-2])$/;
export const dateRe = /^\d{4}-\d{2}-\d{2}$/;
export const currentMonth = () => todayISO().slice(0, 7);

/** Data que existe no calendário (recusa 31/02, mês 13…), entre 1970 e 2100. */
export function isValidDate(value: string) {
  if (!dateRe.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (y < 1970 || y > 2100) return false;
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === value;
}

export const dateSchema = z.string().refine(isValidDate, 'data inválida');

const MAX_AMOUNT = 1_000_000_000; // R$ 1 bilhão: mantém os centavos exatos nas somas
/** Valor positivo que vale pelo menos 1 centavo. */
export const moneySchema = z.number().max(MAX_AMOUNT, 'valor alto demais').refine((v) => toCents(v) > 0, 'informe um valor maior que zero');

export function parse<T>(schema: z.ZodType<T>, data: unknown, res: Response): T | null {
  const r = schema.safeParse(data);
  if (!r.success) {
    res.status(400).json({ error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    return null;
  }
  return r.data;
}

/** A categoria precisa ser do usuário e do mesmo tipo (entrada/saída) do lançamento. */
export function ensureCategory(userId: number, categoryId: number | null | undefined, type: 'income' | 'expense', res: Response) {
  if (categoryId == null) return true;
  const row = db.prepare('SELECT type FROM categories WHERE id = ? AND user_id = ?').get(categoryId, userId) as { type: string } | undefined;
  if (row?.type === type) return true;
  res.status(400).json({ error: row ? 'A categoria não combina com o tipo (entrada ou saída)' : 'Categoria inválida' });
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
