import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const dbPath = resolve(process.env.DB_PATH ?? 'data/financas.db');
mkdirSync(dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS categories (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name     TEXT NOT NULL,
    type     TEXT NOT NULL CHECK (type IN ('income','expense')),
    color    TEXT NOT NULL DEFAULT '#64748b'
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id  INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    type         TEXT NOT NULL CHECK (type IN ('income','expense')),
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    description  TEXT NOT NULL,
    date         TEXT NOT NULL,           -- YYYY-MM-DD
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, date);

  CREATE TABLE IF NOT EXISTS budgets (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id  INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    month        TEXT NOT NULL,           -- YYYY-MM
    limit_cents  INTEGER NOT NULL CHECK (limit_cents > 0),
    UNIQUE (user_id, category_id, month)
  );

  CREATE TABLE IF NOT EXISTS recurrences (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id  INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    type         TEXT NOT NULL CHECK (type IN ('income','expense')),
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    description  TEXT NOT NULL,
    frequency    TEXT NOT NULL CHECK (frequency IN ('weekly','monthly','yearly')),
    start_date   TEXT NOT NULL,           -- YYYY-MM-DD (1ª ocorrência)
    end_date     TEXT,                    -- inclusive; NULL = sem fim
    generated    INTEGER NOT NULL DEFAULT 0, -- quantas ocorrências já viraram transação
    active       INTEGER NOT NULL DEFAULT 1,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS accounts (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id               INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name                  TEXT NOT NULL,
    kind                  TEXT NOT NULL CHECK (kind IN ('checking','savings','wallet','investment','credit_card')),
    color                 TEXT NOT NULL DEFAULT '#4f46e5',
    initial_balance_cents INTEGER NOT NULL DEFAULT 0,
    credit_limit_cents    INTEGER,          -- só cartão
    closing_day           INTEGER CHECK (closing_day BETWEEN 1 AND 31),
    due_day               INTEGER CHECK (due_day BETWEEN 1 AND 31),
    archived              INTEGER NOT NULL DEFAULT 0,
    created_at            TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Transferências não são receita nem despesa: só movem saldo entre contas.
  -- Pagar a fatura do cartão = transferir da conta para o cartão (invoice_month = fatura paga).
  CREATE TABLE IF NOT EXISTS transfers (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    to_account_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    amount_cents    INTEGER NOT NULL CHECK (amount_cents > 0),
    description     TEXT NOT NULL DEFAULT '',
    date            TEXT NOT NULL,
    invoice_month   TEXT,                   -- YYYY-MM, quando é pagamento de fatura
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Metas de economia. account_id (opcional) = conta onde o dinheiro fica guardado.
  CREATE TABLE IF NOT EXISTS goals (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    target_cents INTEGER NOT NULL CHECK (target_cents > 0),
    target_date  TEXT,                    -- YYYY-MM-DD, opcional
    color        TEXT NOT NULL DEFAULT '#5b4cf0',
    icon         TEXT NOT NULL DEFAULT 'piggy',
    account_id   INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    archived     INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Aportes (positivos) e retiradas (negativos). transfer_id liga ao movimento real entre contas.
  CREATE TABLE IF NOT EXISTS goal_contributions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    goal_id      INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    amount_cents INTEGER NOT NULL CHECK (amount_cents <> 0),
    date         TEXT NOT NULL,
    note         TEXT NOT NULL DEFAULT '',
    transfer_id  INTEGER REFERENCES transfers(id) ON DELETE SET NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_goal_contrib ON goal_contributions(goal_id, date);

  -- Cada importação de extrato; permite desfazer o lote inteiro.
  CREATE TABLE IF NOT EXISTS imports (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    file_name   TEXT NOT NULL,
    format      TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

/* ───────────── Migrações ───────────── */

function addColumn(table: string, column: string, ddl: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

addColumn('users', 'token_version', 'INTEGER NOT NULL DEFAULT 0'); // trocar a senha encerra as outras sessões
addColumn('transactions', 'recurrence_id', 'INTEGER REFERENCES recurrences(id) ON DELETE SET NULL');
addColumn('transactions', 'account_id', 'INTEGER REFERENCES accounts(id)');
addColumn('recurrences', 'account_id', 'INTEGER REFERENCES accounts(id)');
addColumn('transactions', 'external_id', 'TEXT');   // FITID do OFX ou hash da linha do CSV
addColumn('transactions', 'import_id', 'INTEGER REFERENCES imports(id) ON DELETE SET NULL');
db.exec('CREATE INDEX IF NOT EXISTS idx_tx_account_date ON transactions(account_id, date)');
db.exec('CREATE INDEX IF NOT EXISTS idx_tx_account_external ON transactions(account_id, external_id)');

// Usuários antigos ganham uma conta padrão, e os lançamentos sem conta vão para ela.
db.exec(`
  INSERT INTO accounts (user_id, name, kind)
    SELECT u.id, 'Conta principal', 'checking' FROM users u
    WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.user_id = u.id);
  UPDATE transactions SET account_id = (SELECT MIN(a.id) FROM accounts a WHERE a.user_id = transactions.user_id)
    WHERE account_id IS NULL;
  UPDATE recurrences SET account_id = (SELECT MIN(a.id) FROM accounts a WHERE a.user_id = recurrences.user_id)
    WHERE account_id IS NULL;
`);

export function seedDefaultAccount(userId: number) {
  db.prepare("INSERT INTO accounts (user_id, name, kind) VALUES (?, 'Conta principal', 'checking')").run(userId);
}

/* ───────────── Recorrências ───────────── */

export type Frequency = 'weekly' | 'monthly' | 'yearly';
const pad = (n: number) => String(n).padStart(2, '0');

/** Data da n-ésima ocorrência (n = 0 é a start_date). Mensal/anual mantém o dia original, limitado ao fim do mês. */
export function occurrenceDate(start: string, frequency: Frequency, n: number): string {
  const [y, m, d] = start.split('-').map(Number);
  if (frequency === 'weekly') {
    const dt = new Date(Date.UTC(y, m - 1, d + 7 * n));
    return dt.toISOString().slice(0, 10);
  }
  const months = frequency === 'monthly' ? n : 12 * n;
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}-${pad(Math.min(d, lastDay))}`;
}

export const todayISO = () => {
  const t = new Date();
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
};

/** Cria as transações vencidas (até hoje) de todas as recorrências ativas do usuário. */
export function materializeRecurrences(userId: number, until = todayISO()) {
  const recs = db.prepare('SELECT * FROM recurrences WHERE user_id = ? AND active = 1').all(userId) as any[];
  if (!recs.length) return;
  const insert = db.prepare('INSERT INTO transactions (user_id, category_id, type, amount_cents, description, date, recurrence_id, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const bump = db.prepare('UPDATE recurrences SET generated = ? WHERE id = ?');

  for (const r of recs) {
    let n = Number(r.generated);
    const startN = n;
    db.exec('BEGIN');
    try {
      for (;;) {
        const date = occurrenceDate(r.start_date, r.frequency, n);
        if (date > until || (r.end_date && date > r.end_date)) break;
        insert.run(userId, r.category_id, r.type, r.amount_cents, r.description, date, r.id, r.account_id);
        n++;
      }
      if (n !== startN) bump.run(n, r.id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

const DEFAULT_CATEGORIES: Array<[string, 'income' | 'expense', string]> = [
  ['Salário', 'income', '#16a34a'],
  ['Freelance', 'income', '#0d9488'],
  ['Outras receitas', 'income', '#65a30d'],
  ['Moradia', 'expense', '#2563eb'],
  ['Alimentação', 'expense', '#ea580c'],
  ['Transporte', 'expense', '#9333ea'],
  ['Saúde', 'expense', '#dc2626'],
  ['Lazer', 'expense', '#db2777'],
  ['Educação', 'expense', '#0891b2'],
  ['Outros', 'expense', '#64748b'],
];

export function seedDefaultCategories(userId: number) {
  const stmt = db.prepare('INSERT INTO categories (user_id, name, type, color) VALUES (?, ?, ?, ?)');
  for (const [name, type, color] of DEFAULT_CATEGORIES) stmt.run(userId, name, type, color);
}

export const toCents = (v: number) => Math.round(v * 100);
export const fromCents = (v: number | bigint | null | undefined) => Number(v ?? 0) / 100;
