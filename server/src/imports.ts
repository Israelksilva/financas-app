import { Router } from 'express';
import { z } from 'zod';
import { db, toCents } from './db.ts';
import { uid, parse, ensureAccount, dateSchema, moneySchema, addDays } from './util.ts';
import {
  looksLikeOfx, parseOfx, parseCsv, buildCategorySuggester, isCardPayment, normalizeDescription,
  type ParsedRow, type CsvMapping,
} from './importers.ts';

export const importsRouter = Router();

type RowStatus = 'new' | 'duplicate' | 'possible_duplicate' | 'payment';

const mappingSchema = z.object({
  date: z.number().int().min(0),
  description: z.number().int().min(0),
  amount: z.number().int().min(0).nullable(),
  credit: z.number().int().min(0).nullable(),
  debit: z.number().int().min(0).nullable(),
}).refine((m) => m.amount !== null || m.credit !== null || m.debit !== null, { message: 'Escolha a coluna de valor' });

const previewSchema = z.object({
  accountId: z.number().int(),
  fileName: z.string().default('extrato'),
  content: z.string().min(1).max(5_000_000),
  mapping: mappingSchema.nullable().optional(),
  invert: z.boolean().nullable().optional(),
});

/** ID estável para linhas de CSV (que não têm FITID): data|valor|descrição|n-ésima repetição. */
function withCsvIds(rows: ParsedRow[]) {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = `${r.date}|${toCents(r.amount)}|${normalizeDescription(r.description)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { ...r, externalId: `csv:${base}|${n}` };
  });
}

importsRouter.post('/import/preview', (req, res) => {
  const userId = uid(req);
  const b = parse(previewSchema, req.body, res);
  if (!b || !ensureAccount(userId, b.accountId, res)) return;
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(b.accountId) as any;
  const isCard = account.kind === 'credit_card';

  const format = looksLikeOfx(b.content) ? 'ofx' : 'csv';
  let rows: ParsedRow[];
  let errors: { line: number; message: string }[];
  let headers: string[] = [];
  let mapping: CsvMapping | null = null;
  let sample: string[][] = [];

  if (format === 'ofx') {
    ({ rows, errors } = parseOfx(b.content));
  } else {
    const r = parseCsv(b.content, b.mapping ?? null);
    rows = withCsvIds(r.rows);
    errors = r.errors;
    headers = r.headers;
    mapping = r.mapping;
    sample = r.sample;
  }

  // Extratos de cartão em CSV costumam listar compras como valores positivos.
  const positiveShare = rows.length ? rows.filter((r) => r.amount > 0).length / rows.length : 0;
  const invert = b.invert ?? (isCard && format === 'csv' && positiveShare > 0.5);
  if (invert) rows = rows.map((r) => ({ ...r, amount: -r.amount }));

  // Sugestão de categoria a partir do histórico do usuário
  const history = db.prepare('SELECT description, category_id, type FROM transactions WHERE user_id = ? ORDER BY date DESC, id DESC LIMIT 5000').all(userId) as any[];
  const categories = db.prepare('SELECT id, name, type FROM categories WHERE user_id = ?').all(userId) as any[];
  const suggest = buildCategorySuggester(history, categories);

  // Duplicatas: mesmo ID externo (exata) ou mesmo valor e tipo em até 3 dias (provável)
  const existingIds = new Set(
    (db.prepare('SELECT external_id FROM transactions WHERE account_id = ? AND external_id IS NOT NULL').all(b.accountId) as any[]).map((r) => r.external_id),
  );
  const dates = rows.map((r) => r.date).sort();
  const nearby = dates.length
    ? (db.prepare(`
        SELECT id, date, type, amount_cents, description FROM transactions
        WHERE account_id = ? AND date BETWEEN ? AND ?
      `).all(b.accountId, addDays(dates[0], -3), addDays(dates[dates.length - 1], 3)) as any[])
    : [];
  const usedNearby = new Set<number>();

  const out = rows.map((r, i) => {
    const type = r.amount > 0 ? 'income' : 'expense';
    const amount = Math.abs(r.amount);
    let status: RowStatus = 'new';
    let match: { date: string; description: string } | null = null;

    if (r.externalId && existingIds.has(r.externalId)) status = 'duplicate';
    else if (isCard && type === 'income' && isCardPayment(r.description)) status = 'payment';
    else {
      const cents = toCents(amount);
      const hit = nearby.find((t) =>
        !usedNearby.has(t.id) && t.type === type && Number(t.amount_cents) === cents &&
        t.date >= addDays(r.date, -3) && t.date <= addDays(r.date, 3));
      if (hit) {
        usedNearby.add(hit.id);
        status = 'possible_duplicate';
        match = { date: hit.date, description: hit.description };
      }
    }

    return {
      key: i,
      line: r.line,
      date: r.date,
      description: r.description,
      amount,
      type,
      externalId: r.externalId,
      categoryId: suggest(r.description, type),
      status,
      match,
      include: status === 'new',
    };
  });

  res.json({ format, headers, sample, mapping, inverted: invert, rows: out, errors });
});

const commitSchema = z.object({
  accountId: z.number().int(),
  fileName: z.string().default('extrato'),
  format: z.enum(['ofx', 'csv']),
  rows: z.array(z.object({
    date: dateSchema,
    description: z.string().trim().min(1).max(200),
    amount: moneySchema,
    type: z.enum(['income', 'expense']),
    categoryId: z.number().int().nullable(),
    externalId: z.string().max(300).nullable(),
  })).min(1).max(5000),
});

importsRouter.post('/import/commit', (req, res) => {
  const userId = uid(req);
  const b = parse(commitSchema, req.body, res);
  if (!b || !ensureAccount(userId, b.accountId, res)) return;

  const catType = new Map((db.prepare('SELECT id, type FROM categories WHERE user_id = ?').all(userId) as any[]).map((c) => [c.id, c.type]));
  if (b.rows.some((r) => r.categoryId !== null && catType.get(r.categoryId) !== r.type)) {
    return res.status(400).json({ error: 'Categoria inválida' });
  }
  const exists = db.prepare('SELECT 1 FROM transactions WHERE account_id = ? AND external_id = ?');
  const insert = db.prepare(`
    INSERT INTO transactions (user_id, account_id, category_id, type, amount_cents, description, date, external_id, import_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    const importId = Number(db.prepare('INSERT INTO imports (user_id, account_id, file_name, format) VALUES (?, ?, ?, ?)')
      .run(userId, b.accountId, b.fileName, b.format).lastInsertRowid);
    let inserted = 0;
    let skipped = 0;
    for (const r of b.rows) {
      if (r.externalId && exists.get(b.accountId, r.externalId)) { skipped++; continue; }
      insert.run(userId, b.accountId, r.categoryId, r.type, toCents(r.amount), r.description, r.date, r.externalId, importId);
      inserted++;
    }
    if (!inserted) db.prepare('DELETE FROM imports WHERE id = ?').run(importId);
    db.exec('COMMIT');
    res.status(201).json({ importId: inserted ? importId : null, inserted, skipped });
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
});

importsRouter.get('/imports', (req, res) => {
  const rows = db.prepare(`
    SELECT i.id, i.file_name, i.format, i.created_at, a.name AS account_name,
      (SELECT COUNT(*) FROM transactions t WHERE t.import_id = i.id) AS count,
      (SELECT MIN(date) FROM transactions t WHERE t.import_id = i.id) AS first_date,
      (SELECT MAX(date) FROM transactions t WHERE t.import_id = i.id) AS last_date
    FROM imports i JOIN accounts a ON a.id = i.account_id
    WHERE i.user_id = ? ORDER BY i.id DESC LIMIT 20
  `).all(uid(req)) as any[];
  res.json(rows.map((r) => ({
    id: r.id, fileName: r.file_name, format: r.format, createdAt: r.created_at, accountName: r.account_name,
    count: Number(r.count), firstDate: r.first_date, lastDate: r.last_date,
  })));
});

/** Desfaz a importação: remove as transações criadas por ela. */
importsRouter.delete('/imports/:id', (req, res) => {
  const userId = uid(req);
  const id = Number(req.params.id);
  if (!db.prepare('SELECT 1 FROM imports WHERE id = ? AND user_id = ?').get(id, userId)) {
    return res.status(404).json({ error: 'Importação não encontrada' });
  }
  db.exec('BEGIN');
  try {
    const { changes } = db.prepare('DELETE FROM transactions WHERE import_id = ? AND user_id = ?').run(id, userId);
    db.prepare('DELETE FROM imports WHERE id = ?').run(id);
    db.exec('COMMIT');
    res.json({ removed: Number(changes) });
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
});
