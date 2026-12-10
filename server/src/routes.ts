import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db, seedDefaultCategories, seedDefaultAccount, toCents, fromCents, materializeRecurrences, occurrenceDate, todayISO, type Frequency } from './db.ts';
import { signToken, requireAuth } from './auth.ts';
import { uid, parse, ensureCategory, ensureAccount, monthRe, currentMonth, dateSchema, moneySchema, addMonths } from './util.ts';
import { accountsRouter } from './accounts.ts';
import { importsRouter } from './imports.ts';
import { goalsRouter } from './goals.ts';

export const router = Router();

/* ───────────── Auth ───────────── */

const registerSchema = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(6, 'mínimo de 6 caracteres'),
});

router.post('/auth/register', (req, res) => {
  const body = parse(registerSchema, req.body, res);
  if (!body) return;
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(body.email)) {
    return res.status(409).json({ error: 'E-mail já cadastrado' });
  }
  const hash = bcrypt.hashSync(body.password, 10);
  const { lastInsertRowid } = db
    .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
    .run(body.name, body.email, hash);
  const id = Number(lastInsertRowid);
  seedDefaultCategories(id);
  seedDefaultAccount(id);
  res.status(201).json({ token: signToken(id), user: { id, name: body.name, email: body.email } });
});

router.post('/auth/login', (req, res) => {
  const body = parse(z.object({ email: z.string().trim().toLowerCase(), password: z.string() }), req.body, res);
  if (!body) return;
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(body.email) as any;
  if (!user || !bcrypt.compareSync(body.password, user.password_hash)) {
    return res.status(401).json({ error: 'E-mail ou senha inválidos' });
  }
  res.json({ token: signToken(user.id, user.token_version), user: { id: user.id, name: user.name, email: user.email } });
});

router.use(requireAuth);

// Gera, sob demanda, as transações recorrentes que venceram desde o último acesso.
router.use((req, _res, next) => {
  materializeRecurrences(uid(req));
  next();
});

router.get('/me', (req, res) => {
  const user = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(uid(req));
  if (!user) return res.status(404).json({ error: 'Usuário não encontrado' });
  res.json(user);
});

// Senha errada responde 400 (e não 401) para a tela não encerrar a sessão.
const passwordMatches = (userId: number, password: string) => {
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as any;
  return !!row && bcrypt.compareSync(password, row.password_hash);
};

router.put('/me/password', (req, res) => {
  const body = parse(z.object({ currentPassword: z.string(), newPassword: z.string().min(6, 'mínimo de 6 caracteres') }), req.body, res);
  if (!body) return;
  const userId = uid(req);
  if (!passwordMatches(userId, body.currentPassword)) return res.status(400).json({ error: 'Senha atual incorreta' });
  db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(bcrypt.hashSync(body.newPassword, 10), userId);
  const { token_version } = db.prepare('SELECT token_version FROM users WHERE id = ?').get(userId) as any;
  res.json({ token: signToken(userId, token_version) });
});

/** Exclui a conta e, em cascata, todos os dados do usuário. */
router.delete('/me', (req, res) => {
  const body = parse(z.object({ password: z.string() }), req.body, res);
  if (!body) return;
  if (!passwordMatches(uid(req), body.password)) return res.status(400).json({ error: 'Senha incorreta' });
  db.prepare('DELETE FROM users WHERE id = ?').run(uid(req));
  res.status(204).end();
});

/* ───────────── Categorias ───────────── */

const categorySchema = z.object({
  name: z.string().trim().min(1).max(60),
  type: z.enum(['income', 'expense']),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#64748b'),
});

router.get('/categories', (req, res) => {
  res.json(db.prepare('SELECT id, name, type, color FROM categories WHERE user_id = ? ORDER BY type, name').all(uid(req)));
});

router.post('/categories', (req, res) => {
  const body = parse(categorySchema, req.body, res);
  if (!body) return;
  const r = db.prepare('INSERT INTO categories (user_id, name, type, color) VALUES (?, ?, ?, ?)').run(uid(req), body.name, body.type, body.color);
  res.status(201).json({ id: Number(r.lastInsertRowid), ...body });
});

router.put('/categories/:id', (req, res) => {
  const body = parse(categorySchema, req.body, res);
  if (!body) return;
  const current = db.prepare('SELECT type FROM categories WHERE id = ? AND user_id = ?').get(Number(req.params.id), uid(req)) as any;
  if (current && current.type !== body.type) {
    return res.status(400).json({ error: 'Não é possível mudar o tipo de uma categoria; crie uma nova' });
  }
  const r = db.prepare('UPDATE categories SET name = ?, type = ?, color = ? WHERE id = ? AND user_id = ?').run(body.name, body.type, body.color, Number(req.params.id), uid(req));
  if (!r.changes) return res.status(404).json({ error: 'Categoria não encontrada' });
  res.json({ id: Number(req.params.id), ...body });
});

router.delete('/categories/:id', (req, res) => {
  const r = db.prepare('DELETE FROM categories WHERE id = ? AND user_id = ?').run(Number(req.params.id), uid(req));
  if (!r.changes) return res.status(404).json({ error: 'Categoria não encontrada' });
  res.status(204).end();
});

/* ───────────── Transações ───────────── */

const txSchema = z.object({
  type: z.enum(['income', 'expense']),
  amount: moneySchema,
  description: z.string().trim().min(1).max(200),
  date: dateSchema,
  categoryId: z.number().int().nullable().optional(),
  accountId: z.number().int(),
});

const validTx = (userId: number, b: { type: 'income' | 'expense'; categoryId?: number | null; accountId: number }, res: import('express').Response) =>
  ensureCategory(userId, b.categoryId, b.type, res) && ensureAccount(userId, b.accountId, res);

function listTransactions(userId: number, q: Record<string, unknown>) {
  const where = ['t.user_id = ?'];
  const params: Array<string | number> = [userId];
  if (typeof q.month === 'string' && monthRe.test(q.month)) { where.push("substr(t.date, 1, 7) = ?"); params.push(q.month); }
  if (q.type === 'income' || q.type === 'expense') { where.push('t.type = ?'); params.push(q.type); }
  if (q.categoryId) { where.push('t.category_id = ?'); params.push(Number(q.categoryId)); }
  if (q.accountId) { where.push('t.account_id = ?'); params.push(Number(q.accountId)); }
  if (typeof q.q === 'string' && q.q.trim()) { where.push('t.description LIKE ?'); params.push(`%${q.q.trim()}%`); }

  const rows = db.prepare(`
    SELECT t.id, t.type, t.amount_cents, t.description, t.date, t.category_id, t.recurrence_id, t.account_id,
           c.name AS category_name, c.color AS category_color, a.name AS account_name, a.kind AS account_kind
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN accounts a ON a.id = t.account_id
    WHERE ${where.join(' AND ')}
    ORDER BY t.date DESC, t.id DESC
  `).all(...params) as any[];

  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    amount: fromCents(r.amount_cents),
    description: r.description,
    date: r.date,
    categoryId: r.category_id,
    categoryName: r.category_name,
    categoryColor: r.category_color,
    recurrenceId: r.recurrence_id,
    accountId: r.account_id,
    accountName: r.account_name,
    accountKind: r.account_kind,
  }));
}

router.get('/transactions', (req, res) => {
  res.json(listTransactions(uid(req), req.query));
});

router.get('/transactions/export', (req, res) => {
  const rows = listTransactions(uid(req), req.query);
  // Texto que começa com = + - @ seria executado como fórmula pelo Excel: o apóstrofo neutraliza.
  const esc = (s: unknown) => `"${String(s ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
  const lines = [
    'data;tipo;descricao;categoria;conta;valor',
    ...rows.map((r) => [r.date, r.type === 'income' ? 'entrada' : 'saida', esc(r.description), esc(r.categoryName), esc(r.accountName), r.amount.toFixed(2).replace('.', ',')].join(';')),
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="transacoes-${typeof req.query.month === 'string' && monthRe.test(req.query.month) ? req.query.month : 'todas'}.csv"`);
  res.send('﻿' + lines.join('\r\n'));
});

router.post('/transactions', (req, res) => {
  const body = parse(txSchema, req.body, res);
  if (!body || !validTx(uid(req), body, res)) return;
  const r = db.prepare('INSERT INTO transactions (user_id, category_id, type, amount_cents, description, date, account_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(uid(req), body.categoryId ?? null, body.type, toCents(body.amount), body.description, body.date, body.accountId);
  res.status(201).json({ id: Number(r.lastInsertRowid), ...body });
});

router.put('/transactions/:id', (req, res) => {
  const body = parse(txSchema, req.body, res);
  if (!body || !validTx(uid(req), body, res)) return;
  const r = db.prepare('UPDATE transactions SET category_id = ?, type = ?, amount_cents = ?, description = ?, date = ?, account_id = ? WHERE id = ? AND user_id = ?')
    .run(body.categoryId ?? null, body.type, toCents(body.amount), body.description, body.date, body.accountId, Number(req.params.id), uid(req));
  if (!r.changes) return res.status(404).json({ error: 'Transação não encontrada' });
  res.json({ id: Number(req.params.id), ...body });
});

router.delete('/transactions/:id', (req, res) => {
  const r = db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?').run(Number(req.params.id), uid(req));
  if (!r.changes) return res.status(404).json({ error: 'Transação não encontrada' });
  res.status(204).end();
});

/* ───────────── Recorrências ───────────── */

function serializeRecurrence(r: any) {
  const next = occurrenceDate(r.start_date, r.frequency, Number(r.generated));
  const finished = !!r.end_date && next > r.end_date;
  return {
    id: r.id,
    type: r.type,
    amount: fromCents(r.amount_cents),
    description: r.description,
    frequency: r.frequency,
    startDate: r.start_date,
    endDate: r.end_date,
    active: !!r.active,
    generated: Number(r.generated),
    nextDate: finished ? null : next,
    categoryId: r.category_id,
    categoryName: r.category_name,
    categoryColor: r.category_color,
    accountId: r.account_id,
    accountName: r.account_name,
  };
}

const RECURRENCE_SELECT = `
  SELECT r.*, c.name AS category_name, c.color AS category_color, a.name AS account_name
  FROM recurrences r LEFT JOIN categories c ON c.id = r.category_id LEFT JOIN accounts a ON a.id = r.account_id`;

const getRecurrence = (userId: number, id: number) =>
  db.prepare(`${RECURRENCE_SELECT} WHERE r.user_id = ? AND r.id = ?`).get(userId, id) as any;

router.get('/recurrences', (req, res) => {
  const rows = db.prepare(`
    ${RECURRENCE_SELECT}
    WHERE r.user_id = ? ORDER BY r.description COLLATE NOCASE, r.id
  `).all(uid(req)) as any[];
  res.json(rows.map(serializeRecurrence));
});

const recurrenceSchema = txSchema.extend({
  frequency: z.enum(['weekly', 'monthly', 'yearly']),
  endDate: dateSchema.nullable().optional(),
});

router.post('/recurrences', (req, res) => {
  const body = parse(recurrenceSchema, req.body, res);
  if (!body || !validTx(uid(req), body, res)) return;
  if (body.endDate && body.endDate < body.date) return res.status(400).json({ error: 'A data final deve ser depois da inicial' });
  const r = db.prepare(`
    INSERT INTO recurrences (user_id, category_id, type, amount_cents, description, frequency, start_date, end_date, account_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(uid(req), body.categoryId ?? null, body.type, toCents(body.amount), body.description, body.frequency, body.date, body.endDate ?? null, body.accountId);
  materializeRecurrences(uid(req)); // gera já as ocorrências passadas/de hoje
  res.status(201).json(serializeRecurrence(getRecurrence(uid(req), Number(r.lastInsertRowid))));
});

// Frequência e data inicial são fixas; alterações valem para as próximas ocorrências.
const recurrenceUpdateSchema = z.object({
  amount: moneySchema,
  description: z.string().trim().min(1).max(200),
  categoryId: z.number().int().nullable().optional(),
  endDate: dateSchema.nullable().optional(),
  active: z.boolean(),
  accountId: z.number().int(),
});

router.put('/recurrences/:id', (req, res) => {
  const userId = uid(req);
  const current = getRecurrence(userId, Number(req.params.id));
  if (!current) return res.status(404).json({ error: 'Recorrência não encontrada' });
  const body = parse(recurrenceUpdateSchema, req.body, res);
  if (!body || !validTx(userId, { ...body, type: current.type }, res)) return;

  // Ao reativar, pula as ocorrências que ficaram para trás durante a pausa.
  let generated = Number(current.generated);
  if (body.active && !current.active) {
    const today = todayISO();
    while (occurrenceDate(current.start_date, current.frequency as Frequency, generated) < today) generated++;
  }

  db.prepare(`
    UPDATE recurrences SET amount_cents = ?, description = ?, category_id = ?, end_date = ?, active = ?, generated = ?, account_id = ?
    WHERE id = ? AND user_id = ?
  `).run(toCents(body.amount), body.description, body.categoryId ?? null, body.endDate ?? null, body.active ? 1 : 0, generated, body.accountId, current.id, userId);
  materializeRecurrences(userId);
  res.json(serializeRecurrence(getRecurrence(userId, current.id)));
});

// As transações já geradas são mantidas (ficam sem vínculo); só param as próximas.
router.delete('/recurrences/:id', (req, res) => {
  const r = db.prepare('DELETE FROM recurrences WHERE id = ? AND user_id = ?').run(Number(req.params.id), uid(req));
  if (!r.changes) return res.status(404).json({ error: 'Recorrência não encontrada' });
  res.status(204).end();
});

/* ───────────── Orçamentos ───────────── */

function budgetsWithSpent(userId: number, month: string) {
  const rows = db.prepare(`
    SELECT b.id, b.category_id, b.limit_cents, c.name, c.color,
      COALESCE((SELECT SUM(t.amount_cents) FROM transactions t
                WHERE t.user_id = b.user_id AND t.category_id = b.category_id
                  AND t.type = 'expense' AND substr(t.date, 1, 7) = b.month), 0) AS spent_cents
    FROM budgets b JOIN categories c ON c.id = b.category_id
    WHERE b.user_id = ? AND b.month = ?
    ORDER BY c.name
  `).all(userId, month) as any[];
  return rows.map((r) => {
    const limit = fromCents(r.limit_cents);
    const spent = fromCents(r.spent_cents);
    return { id: r.id, categoryId: r.category_id, categoryName: r.name, categoryColor: r.color, month, limit, spent, percent: limit ? Math.round((spent / limit) * 100) : 0 };
  });
}

router.get('/budgets', (req, res) => {
  const month = typeof req.query.month === 'string' && monthRe.test(req.query.month) ? req.query.month : currentMonth();
  res.json(budgetsWithSpent(uid(req), month));
});

router.put('/budgets', (req, res) => {
  const body = parse(z.object({ categoryId: z.number().int(), month: z.string().regex(monthRe), limit: moneySchema }), req.body, res);
  if (!body || !ensureCategory(uid(req), body.categoryId, 'expense', res)) return;
  db.prepare(`
    INSERT INTO budgets (user_id, category_id, month, limit_cents) VALUES (?, ?, ?, ?)
    ON CONFLICT (user_id, category_id, month) DO UPDATE SET limit_cents = excluded.limit_cents
  `).run(uid(req), body.categoryId, body.month, toCents(body.limit));
  res.json(budgetsWithSpent(uid(req), body.month));
});

router.delete('/budgets/:id', (req, res) => {
  const r = db.prepare('DELETE FROM budgets WHERE id = ? AND user_id = ?').run(Number(req.params.id), uid(req));
  if (!r.changes) return res.status(404).json({ error: 'Orçamento não encontrado' });
  res.status(204).end();
});

/* ───────────── Dashboard ───────────── */

const shiftMonth = addMonths;

router.use(accountsRouter);
router.use(importsRouter);
router.use(goalsRouter);

router.get('/dashboard', (req, res) => {
  const userId = uid(req);
  const month = typeof req.query.month === 'string' && monthRe.test(req.query.month) ? req.query.month : currentMonth();

  const totals = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN type = 'income'  THEN amount_cents END), 0) AS income,
      COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_cents END), 0) AS expense
    FROM transactions WHERE user_id = ? AND substr(date, 1, 7) = ?
  `).get(userId, month) as any;

  // Patrimônio ao fim do mês = saldos iniciais + resultado acumulado (transferências se anulam).
  const overall = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN type = 'income' THEN amount_cents ELSE -amount_cents END), 0)
         + (SELECT COALESCE(SUM(initial_balance_cents), 0) FROM accounts WHERE user_id = ?) AS balance
    FROM transactions WHERE user_id = ? AND substr(date, 1, 7) <= ?
  `).get(userId, userId, month) as any;

  const byCategory = (db.prepare(`
    SELECT COALESCE(c.name, 'Sem categoria') AS name, COALESCE(c.color, '#94a3b8') AS color, SUM(t.amount_cents) AS total
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.user_id = ? AND t.type = 'expense' AND substr(t.date, 1, 7) = ?
    GROUP BY t.category_id ORDER BY total DESC
  `).all(userId, month) as any[]).map((r) => ({ name: r.name, color: r.color, total: fromCents(r.total) }));

  const from = shiftMonth(month, -5);
  const monthlyRows = db.prepare(`
    SELECT substr(date, 1, 7) AS month,
      COALESCE(SUM(CASE WHEN type = 'income'  THEN amount_cents END), 0) AS income,
      COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_cents END), 0) AS expense
    FROM transactions WHERE user_id = ? AND substr(date, 1, 7) BETWEEN ? AND ?
    GROUP BY 1
  `).all(userId, from, month) as any[];
  const monthly = Array.from({ length: 6 }, (_, i) => {
    const m = shiftMonth(from, i);
    const row = monthlyRows.find((r) => r.month === m);
    return { month: m, income: fromCents(row?.income), expense: fromCents(row?.expense) };
  });

  const budgets = budgetsWithSpent(userId, month);
  const budgetLimit = fromCents(budgets.reduce((s, b) => s + toCents(b.limit), 0));
  const budgetSpent = fromCents(budgets.reduce((s, b) => s + toCents(b.spent), 0));

  res.json({
    month,
    income: fromCents(totals.income),
    expense: fromCents(totals.expense),
    balance: fromCents(totals.income - totals.expense),
    accumulatedBalance: fromCents(overall.balance),
    budget: { limit: budgetLimit, spent: budgetSpent, percent: budgetLimit ? Math.round((budgetSpent / budgetLimit) * 100) : null },
    alerts: budgets.filter((b) => b.percent >= 80),
    byCategory,
    monthly,
  });
});
