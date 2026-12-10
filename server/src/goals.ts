import { Router } from 'express';
import { z } from 'zod';
import { db, toCents, fromCents, todayISO } from './db.ts';
import { uid, parse, ensureAccount, dateSchema, moneySchema, addDays, addMonths, dayIn } from './util.ts';

export const goalsRouter = Router();

export const GOAL_ICONS = ['piggy', 'shield', 'plane', 'home', 'car', 'graduation', 'gift', 'laptop', 'heart', 'baby'] as const;

/* ───────────── Cálculos ───────────── */

const DAYS_PER_MONTH = 30.4375;

/** Meses de calendário (fracionados) entre duas datas YYYY-MM-DD: 24/11 → 24/11 do ano seguinte = 12. */
function monthsBetween(from: string, to: string) {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1) + (d2 - d1) / DAYS_PER_MONTH;
}

/** Soma meses fracionados a uma data: meses inteiros pelo calendário + o resto em dias. */
function addMonthsFrac(date: string, months: number) {
  const whole = Math.floor(months);
  const day = Number(date.slice(8, 10));
  const base = dayIn(addMonths(date.slice(0, 7), whole), day);
  return addDays(base, Math.round((months - whole) * DAYS_PER_MONTH));
}

export type GoalStatus = 'completed' | 'on_track' | 'behind' | 'overdue' | 'no_deadline' | 'not_started';

/**
 * Situação da meta:
 * - ritmo = média de aportes líquidos dos últimos 90 dias, por mês;
 * - aporte necessário = quanto falta ÷ meses até o prazo;
 * - "no ritmo" se o ritmo cobre ≥ 95% do necessário.
 */
export function computeGoal(g: { target_cents: number; target_date: string | null; created_at: string }, saved: number, last90: number, today = todayISO()) {
  const target = fromCents(g.target_cents);
  const remaining = Math.max(0, Math.round((target - saved) * 100) / 100);
  const percent = target > 0 ? Math.min(100, Math.round((saved / target) * 1000) / 10) : 0;
  const pace = Math.round((last90 / 3) * 100) / 100; // R$/mês

  let monthlyNeeded: number | null = null;
  let monthsLeft: number | null = null;
  let status: GoalStatus;

  if (remaining <= 0) status = 'completed';
  else if (!g.target_date) status = 'no_deadline';
  else if (today > g.target_date) status = 'overdue';
  else {
    monthsLeft = Math.max(monthsBetween(today, g.target_date), 0.5);
    monthlyNeeded = Math.ceil((remaining / monthsLeft) * 100) / 100;
    status = saved <= 0 && pace <= 0 ? 'not_started' : pace >= monthlyNeeded * 0.95 ? 'on_track' : 'behind';
  }

  // Previsão de conclusão no ritmo atual
  let projectedDate: string | null = null;
  if (remaining > 0 && pace > 0) {
    const months = remaining / pace;
    if (months < 12 * 50) projectedDate = addMonthsFrac(today, months);
  }

  return {
    target, saved, remaining, percent, pace, monthlyNeeded,
    monthsLeft: monthsLeft === null ? null : Math.round(monthsLeft * 10) / 10,
    status, projectedDate,
  };
}

function loadGoals(userId: number, id?: number) {
  const today = todayISO();
  const since = addDays(today, -90);
  const rows = db.prepare(`
    SELECT g.*, a.name AS account_name,
      COALESCE((SELECT SUM(amount_cents) FROM goal_contributions c WHERE c.goal_id = g.id), 0) AS saved_cents,
      COALESCE((SELECT SUM(amount_cents) FROM goal_contributions c WHERE c.goal_id = g.id AND c.date > ?), 0) AS last90_cents,
      (SELECT COUNT(*) FROM goal_contributions c WHERE c.goal_id = g.id) AS contributions
    FROM goals g LEFT JOIN accounts a ON a.id = g.account_id
    WHERE g.user_id = ? ${id ? 'AND g.id = ?' : ''}
    ORDER BY g.archived, g.target_date IS NULL, g.target_date, g.name COLLATE NOCASE
  `).all(...([since, userId, ...(id ? [id] : [])] as [string, number, ...number[]])) as any[];

  const goals = rows.map((g) => ({
    id: g.id,
    name: g.name,
    targetDate: g.target_date,
    color: g.color,
    icon: g.icon,
    accountId: g.account_id,
    accountName: g.account_name,
    archived: !!g.archived,
    createdAt: g.created_at,
    contributions: Number(g.contributions),
    ...computeGoal(g, fromCents(g.saved_cents), fromCents(g.last90_cents), today),
  }));
  // Em andamento primeiro (pela ordem do SQL: prazo mais próximo), concluídas e arquivadas no fim.
  const rank = (g: (typeof goals)[number]) => (g.archived ? 2 : g.status === 'completed' ? 1 : 0);
  return goals.map((g, i) => ({ g, i })).sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i).map((x) => x.g);
}

/* ───────────── Metas ───────────── */

const goalSchema = z.object({
  name: z.string().trim().min(1).max(80),
  target: moneySchema,
  targetDate: dateSchema.nullable().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#5b4cf0'),
  icon: z.enum(GOAL_ICONS).default('piggy'),
  accountId: z.number().int().nullable().optional(),
  archived: z.boolean().default(false),
});

goalsRouter.get('/goals', (req, res) => {
  res.json(loadGoals(uid(req)));
});

goalsRouter.post('/goals', (req, res) => {
  const userId = uid(req);
  const b = parse(goalSchema, req.body, res);
  if (!b || (b.accountId != null && !ensureAccount(userId, b.accountId, res))) return;
  const r = db.prepare(`
    INSERT INTO goals (user_id, name, target_cents, target_date, color, icon, account_id, archived)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(userId, b.name, toCents(b.target), b.targetDate ?? null, b.color, b.icon, b.accountId ?? null, b.archived ? 1 : 0);
  res.status(201).json(loadGoals(userId, Number(r.lastInsertRowid))[0]);
});

goalsRouter.put('/goals/:id', (req, res) => {
  const userId = uid(req);
  const b = parse(goalSchema, req.body, res);
  if (!b || (b.accountId != null && !ensureAccount(userId, b.accountId, res))) return;
  const r = db.prepare(`
    UPDATE goals SET name = ?, target_cents = ?, target_date = ?, color = ?, icon = ?, account_id = ?, archived = ?
    WHERE id = ? AND user_id = ?
  `).run(b.name, toCents(b.target), b.targetDate ?? null, b.color, b.icon, b.accountId ?? null, b.archived ? 1 : 0, Number(req.params.id), userId);
  if (!r.changes) return res.status(404).json({ error: 'Meta não encontrada' });
  res.json(loadGoals(userId, Number(req.params.id))[0]);
});

/** Exclui a meta e os aportes. Transferências reais feitas pelos aportes são mantidas (o dinheiro continua nas contas). */
goalsRouter.delete('/goals/:id', (req, res) => {
  const r = db.prepare('DELETE FROM goals WHERE id = ? AND user_id = ?').run(Number(req.params.id), uid(req));
  if (!r.changes) return res.status(404).json({ error: 'Meta não encontrada' });
  res.status(204).end();
});

/* ───────────── Aportes ───────────── */

const ownGoal = (userId: number, id: number) =>
  db.prepare('SELECT * FROM goals WHERE id = ? AND user_id = ?').get(id, userId) as any;

goalsRouter.get('/goals/:id/contributions', (req, res) => {
  const goal = ownGoal(uid(req), Number(req.params.id));
  if (!goal) return res.status(404).json({ error: 'Meta não encontrada' });
  const rows = db.prepare(`
    SELECT c.*, f.name AS from_name
    FROM goal_contributions c
    LEFT JOIN transfers t ON t.id = c.transfer_id
    LEFT JOIN accounts f ON f.id = t.from_account_id
    WHERE c.goal_id = ? ORDER BY c.date DESC, c.id DESC
  `).all(goal.id) as any[];
  res.json(rows.map((c) => ({
    id: c.id, amount: fromCents(c.amount_cents), date: c.date, note: c.note,
    transferId: c.transfer_id, fromAccountName: c.from_name,
  })));
});

const contributionSchema = z.object({
  amount: z.number().min(-1_000_000_000).max(1_000_000_000).refine((v) => toCents(v) !== 0, 'O valor não pode ser zero'), // negativo = retirada
  date: dateSchema,
  note: z.string().trim().max(200).default(''),
  // Se informado, registra também a transferência real entre a conta e a conta da meta.
  fromAccountId: z.number().int().nullable().optional(),
});

goalsRouter.post('/goals/:id/contributions', (req, res) => {
  const userId = uid(req);
  const goal = ownGoal(userId, Number(req.params.id));
  if (!goal) return res.status(404).json({ error: 'Meta não encontrada' });
  const b = parse(contributionSchema, req.body, res);
  if (!b) return;

  const cents = toCents(b.amount);
  if (cents < 0) {
    const { saved } = db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS saved FROM goal_contributions WHERE goal_id = ?').get(goal.id) as any;
    if (Number(saved) + cents < 0) return res.status(400).json({ error: 'A retirada é maior que o valor guardado na meta' });
  }

  let transferId: number | null = null;
  if (b.fromAccountId != null) {
    if (!goal.account_id) return res.status(400).json({ error: 'Esta meta não está ligada a uma conta' });
    if (!ensureAccount(userId, b.fromAccountId, res)) return;
    if (b.fromAccountId === goal.account_id) return res.status(400).json({ error: 'Escolha uma conta diferente da conta da meta' });
  }

  db.exec('BEGIN');
  try {
    if (b.fromAccountId != null) {
      // Aporte: conta → conta da meta. Retirada: conta da meta → conta.
      const [from, to] = cents > 0 ? [b.fromAccountId, goal.account_id] : [goal.account_id, b.fromAccountId];
      transferId = Number(db.prepare(`
        INSERT INTO transfers (user_id, from_account_id, to_account_id, amount_cents, description, date)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(userId, from, to, Math.abs(cents), `${cents > 0 ? 'Aporte' : 'Retirada'}: ${goal.name}`, b.date).lastInsertRowid);
    }
    const r = db.prepare('INSERT INTO goal_contributions (goal_id, amount_cents, date, note, transfer_id) VALUES (?, ?, ?, ?, ?)')
      .run(goal.id, cents, b.date, b.note, transferId);
    db.exec('COMMIT');
    res.status(201).json({ id: Number(r.lastInsertRowid), goal: loadGoals(userId, goal.id)[0] });
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
});

/** Remove o aporte e, se houver, a transferência real criada junto com ele. */
goalsRouter.delete('/goals/:id/contributions/:cid', (req, res) => {
  const userId = uid(req);
  const goal = ownGoal(userId, Number(req.params.id));
  if (!goal) return res.status(404).json({ error: 'Meta não encontrada' });
  const c = db.prepare('SELECT * FROM goal_contributions WHERE id = ? AND goal_id = ?').get(Number(req.params.cid), goal.id) as any;
  if (!c) return res.status(404).json({ error: 'Aporte não encontrado' });
  const { saved } = db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS saved FROM goal_contributions WHERE goal_id = ?').get(goal.id) as any;
  if (Number(saved) - Number(c.amount_cents) < 0) {
    return res.status(400).json({ error: 'Exclua antes as retiradas: sem este aporte a meta ficaria negativa' });
  }
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM goal_contributions WHERE id = ?').run(c.id);
    if (c.transfer_id) db.prepare('DELETE FROM transfers WHERE id = ? AND user_id = ?').run(c.transfer_id, userId);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  res.json(loadGoals(userId, goal.id)[0]);
});
