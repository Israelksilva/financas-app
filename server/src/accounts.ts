import { Router } from 'express';
import { z } from 'zod';
import { db, toCents, fromCents, todayISO } from './db.ts';
import { uid, parse, ensureAccount, monthRe, dateSchema, moneySchema, addMonths, dayIn, addDays } from './util.ts';

export const accountsRouter = Router();

/* ───────────── Faturas de cartão ─────────────
 * A fatura do mês M fecha no dia `closing_day` de M e inclui as compras do dia seguinte
 * ao fechamento anterior até o fechamento de M. Vence no `due_day` de M (se o vencimento
 * for depois do fechamento) ou de M+1.
 */

export function invoicePeriod(ym: string, closingDay: number, dueDay: number) {
  const end = dayIn(ym, closingDay);
  const start = addDays(dayIn(addMonths(ym, -1), closingDay), 1);
  const due = dueDay > closingDay ? dayIn(ym, dueDay) : dayIn(addMonths(ym, 1), dueDay);
  return { month: ym, start, end, due };
}

/** Em qual fatura (mês de fechamento) cai uma compra feita em `date`. */
export function invoiceMonthOf(date: string, closingDay: number) {
  const ym = date.slice(0, 7);
  return date <= dayIn(ym, closingDay) ? ym : addMonths(ym, 1);
}

function invoiceSummary(account: any, ym: string) {
  const p = invoicePeriod(ym, account.closing_day, account.due_day);
  const { total } = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_cents ELSE -amount_cents END), 0) AS total
    FROM transactions WHERE account_id = ? AND date BETWEEN ? AND ?
  `).get(account.id, p.start, p.end) as any;
  const { paid } = db.prepare(`
    SELECT COALESCE(SUM(amount_cents), 0) AS paid FROM transfers WHERE to_account_id = ? AND invoice_month = ?
  `).get(account.id, ym) as any;
  const totalN = fromCents(total);
  const paidN = fromCents(paid);
  const today = todayISO();
  const status =
    totalN > 0 && paidN >= totalN ? 'paid'
    : today <= p.end ? 'open'
    : totalN <= 0 ? 'paid'
    : today > p.due ? 'overdue'
    : 'closed';
  return { ...p, total: totalN, paid: paidN, remaining: Math.max(0, Math.round((totalN - paidN) * 100) / 100), status };
}

/* ───────────── Saldos ───────────── */

function balanceCents(accountId: number) {
  const r = db.prepare(`
    SELECT a.initial_balance_cents
      + COALESCE((SELECT SUM(CASE WHEN t.type = 'income' THEN t.amount_cents ELSE -t.amount_cents END)
                  FROM transactions t WHERE t.account_id = a.id), 0)
      + COALESCE((SELECT SUM(amount_cents) FROM transfers WHERE to_account_id = a.id), 0)
      - COALESCE((SELECT SUM(amount_cents) FROM transfers WHERE from_account_id = a.id), 0) AS balance
    FROM accounts a WHERE a.id = ?
  `).get(accountId) as any;
  return Number(r?.balance ?? 0);
}

/** Patrimônio líquido: soma dos saldos de todas as contas (cartões entram negativos). */
export function netWorth(userId: number) {
  const ids = db.prepare('SELECT id FROM accounts WHERE user_id = ?').all(userId) as any[];
  return fromCents(ids.reduce((s, a) => s + balanceCents(a.id), 0));
}

function serialize(a: any) {
  const balance = fromCents(balanceCents(a.id));
  const base = {
    id: a.id, name: a.name, kind: a.kind, color: a.color, archived: !!a.archived,
    initialBalance: fromCents(a.initial_balance_cents), balance,
  };
  if (a.kind !== 'credit_card') return base;

  const limit = a.credit_limit_cents == null ? null : fromCents(a.credit_limit_cents);
  const used = Math.max(0, -balance);
  const currentMonth = invoiceMonthOf(todayISO(), a.closing_day);
  return {
    ...base,
    closingDay: a.closing_day, dueDay: a.due_day, creditLimit: limit,
    used, available: limit == null ? null : Math.round((limit - used) * 100) / 100,
    currentInvoice: invoiceSummary(a, currentMonth),
    lastInvoice: invoiceSummary(a, addMonths(currentMonth, -1)),
  };
}

const getAccount = (userId: number, id: number) =>
  db.prepare('SELECT * FROM accounts WHERE id = ? AND user_id = ?').get(id, userId) as any;

/* ───────────── Rotas: contas ───────────── */

const accountSchema = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(['checking', 'savings', 'wallet', 'investment', 'credit_card']),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#4f46e5'),
  initialBalance: z.number().min(-1_000_000_000).max(1_000_000_000).default(0),
  creditLimit: moneySchema.nullable().optional(),
  closingDay: z.number().int().min(1).max(31).nullable().optional(),
  dueDay: z.number().int().min(1).max(31).nullable().optional(),
  archived: z.boolean().default(false),
}).refine((a) => a.kind !== 'credit_card' || (a.closingDay && a.dueDay), {
  message: 'Cartão precisa de dia de fechamento e de vencimento', path: ['closingDay'],
});

const accountRow = (b: z.infer<typeof accountSchema>) => {
  const card = b.kind === 'credit_card';
  return [
    b.name, b.kind, b.color, card ? 0 : toCents(b.initialBalance),
    card && b.creditLimit ? toCents(b.creditLimit) : null,
    card ? b.closingDay! : null, card ? b.dueDay! : null, b.archived ? 1 : 0,
  ] as const;
};

accountsRouter.get('/accounts', (req, res) => {
  const rows = db.prepare(`
    SELECT * FROM accounts WHERE user_id = ?
    ORDER BY archived, CASE kind WHEN 'credit_card' THEN 1 ELSE 0 END, name COLLATE NOCASE
  `).all(uid(req)) as any[];
  res.json(rows.map(serialize));
});

accountsRouter.post('/accounts', (req, res) => {
  const b = parse(accountSchema, req.body, res);
  if (!b) return;
  const r = db.prepare(`
    INSERT INTO accounts (name, kind, color, initial_balance_cents, credit_limit_cents, closing_day, due_day, archived, user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(...accountRow(b), uid(req));
  res.status(201).json(serialize(getAccount(uid(req), Number(r.lastInsertRowid))));
});

accountsRouter.put('/accounts/:id', (req, res) => {
  const b = parse(accountSchema, req.body, res);
  if (!b) return;
  const current = getAccount(uid(req), Number(req.params.id));
  if (!current) return res.status(404).json({ error: 'Conta não encontrada' });
  if ((current.kind === 'credit_card') !== (b.kind === 'credit_card')) {
    return res.status(400).json({ error: 'Não é possível converter entre conta e cartão; crie uma nova' });
  }
  db.prepare(`
    UPDATE accounts SET name = ?, kind = ?, color = ?, initial_balance_cents = ?, credit_limit_cents = ?,
      closing_day = ?, due_day = ?, archived = ?
    WHERE id = ? AND user_id = ?
  `).run(...accountRow(b), current.id, uid(req));
  res.json(serialize(getAccount(uid(req), current.id)));
});

accountsRouter.delete('/accounts/:id', (req, res) => {
  const userId = uid(req);
  const id = Number(req.params.id);
  if (!getAccount(userId, id)) return res.status(404).json({ error: 'Conta não encontrada' });
  const used = db.prepare(`
    SELECT (SELECT COUNT(*) FROM transactions WHERE account_id = ?)
         + (SELECT COUNT(*) FROM recurrences WHERE account_id = ?)
         + (SELECT COUNT(*) FROM transfers WHERE from_account_id = ? OR to_account_id = ?) AS n
  `).get(id, id, id, id) as any;
  if (Number(used.n) > 0) return res.status(409).json({ error: 'A conta tem lançamentos. Arquive-a em vez de excluir.' });
  db.prepare('DELETE FROM accounts WHERE id = ? AND user_id = ?').run(id, userId);
  res.status(204).end();
});

accountsRouter.get('/accounts/:id/invoice', (req, res) => {
  const a = getAccount(uid(req), Number(req.params.id));
  if (!a || a.kind !== 'credit_card') return res.status(404).json({ error: 'Cartão não encontrado' });
  const ym = typeof req.query.month === 'string' && monthRe.test(req.query.month) ? req.query.month : invoiceMonthOf(todayISO(), a.closing_day);
  const summary = invoiceSummary(a, ym);
  const items = (db.prepare(`
    SELECT t.id, t.type, t.amount_cents, t.description, t.date, c.name AS category_name, c.color AS category_color
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.account_id = ? AND t.date BETWEEN ? AND ?
    ORDER BY t.date DESC, t.id DESC
  `).all(a.id, summary.start, summary.end) as any[]).map((t) => ({
    id: t.id, type: t.type, amount: fromCents(t.amount_cents), description: t.description, date: t.date,
    categoryName: t.category_name, categoryColor: t.category_color,
  }));
  res.json({ ...summary, items });
});

/* ───────────── Rotas: transferências ───────────── */

const transferSchema = z.object({
  fromAccountId: z.number().int(),
  toAccountId: z.number().int(),
  amount: moneySchema,
  date: dateSchema,
  description: z.string().trim().max(200).default(''),
  invoiceMonth: z.string().regex(monthRe).nullable().optional(),
}).refine((t) => t.fromAccountId !== t.toAccountId, { message: 'Escolha contas diferentes', path: ['toAccountId'] });

accountsRouter.get('/transfers', (req, res) => {
  const rows = db.prepare(`
    SELECT t.*, f.name AS from_name, f.color AS from_color, d.name AS to_name, d.color AS to_color
    FROM transfers t JOIN accounts f ON f.id = t.from_account_id JOIN accounts d ON d.id = t.to_account_id
    WHERE t.user_id = ? ORDER BY t.date DESC, t.id DESC LIMIT ?
  `).all(uid(req), Math.min(Number(req.query.limit) || 20, 200)) as any[];
  res.json(rows.map((t) => ({
    id: t.id, amount: fromCents(t.amount_cents), date: t.date, description: t.description, invoiceMonth: t.invoice_month,
    fromAccountId: t.from_account_id, fromName: t.from_name, fromColor: t.from_color,
    toAccountId: t.to_account_id, toName: t.to_name, toColor: t.to_color,
  })));
});

accountsRouter.post('/transfers', (req, res) => {
  const userId = uid(req);
  const b = parse(transferSchema, req.body, res);
  if (!b || !ensureAccount(userId, b.fromAccountId, res) || !ensureAccount(userId, b.toAccountId, res)) return;
  if (b.invoiceMonth && getAccount(userId, b.toAccountId).kind !== 'credit_card') {
    return res.status(400).json({ error: 'Pagamento de fatura precisa ter um cartão como destino' });
  }
  const r = db.prepare(`
    INSERT INTO transfers (user_id, from_account_id, to_account_id, amount_cents, description, date, invoice_month)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, b.fromAccountId, b.toAccountId, toCents(b.amount), b.description, b.date, b.invoiceMonth ?? null);
  res.status(201).json({ id: Number(r.lastInsertRowid), ...b });
});

accountsRouter.delete('/transfers/:id', (req, res) => {
  const r = db.prepare('DELETE FROM transfers WHERE id = ? AND user_id = ?').run(Number(req.params.id), uid(req));
  if (!r.changes) return res.status(404).json({ error: 'Transferência não encontrada' });
  res.status(204).end();
});
