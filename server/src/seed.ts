// Cria um usuário de demonstração com 6 meses de transações, contas e cartão.
// Login: demo@demo.com / demo123
import bcrypt from 'bcryptjs';
import { db, seedDefaultCategories, materializeRecurrences, todayISO } from './db.ts';
import { invoicePeriod, invoiceMonthOf } from './accounts.ts';
import { addMonths } from './util.ts';

const EMAIL = 'demo@demo.com';
db.prepare('DELETE FROM users WHERE email = ?').run(EMAIL);
const { lastInsertRowid } = db
  .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
  .run('Usuário Demo', EMAIL, bcrypt.hashSync('demo123', 10));
const userId = Number(lastInsertRowid);
seedDefaultCategories(userId);

const cats = Object.fromEntries(
  (db.prepare('SELECT id, name FROM categories WHERE user_id = ?').all(userId) as any[]).map((c) => [c.name, c.id]),
);

/* Contas */
const addAccount = db.prepare(`
  INSERT INTO accounts (user_id, name, kind, color, initial_balance_cents, credit_limit_cents, closing_day, due_day)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);
const CHECKING = Number(addAccount.run(userId, 'Conta corrente', 'checking', '#4f46e5', 200000, null, null, null).lastInsertRowid);
const SAVINGS = Number(addAccount.run(userId, 'Poupança', 'savings', '#16a34a', 500000, null, null, null).lastInsertRowid);
const CARD_CLOSING = 3, CARD_DUE = 10;
const CARD = Number(addAccount.run(userId, 'Cartão de crédito', 'credit_card', '#9333ea', 0, 600000, CARD_CLOSING, CARD_DUE).lastInsertRowid);

/* Transações variáveis */
const insert = db.prepare('INSERT INTO transactions (user_id, category_id, type, amount_cents, description, date, account_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
const rand = (min: number, max: number) => Math.round((min + Math.random() * (max - min)) * 100);
const pad = (n: number) => String(n).padStart(2, '0');
const transfer = db.prepare(`
  INSERT INTO transfers (user_id, from_account_id, to_account_id, amount_cents, description, date, invoice_month)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);

/* Metas de economia */
const addGoal = db.prepare(`
  INSERT INTO goals (user_id, name, target_cents, target_date, color, icon, account_id, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);
const contribute = db.prepare('INSERT INTO goal_contributions (goal_id, amount_cents, date, note, transfer_id) VALUES (?, ?, ?, ?, ?)');
const now = new Date();
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthsAgo = (m: number, day: number) => ymd(new Date(now.getFullYear(), now.getMonth() - m, day));
const inMonths = (m: number) => ymd(new Date(now.getFullYear(), now.getMonth() + m, 1));

const RESERVE = Number(addGoal.run(userId, 'Reserva de emergência', 3000000, null, '#16a34a', 'shield', SAVINGS, `${monthsAgo(6, 1)} 00:00:00`).lastInsertRowid);
const TRIP = Number(addGoal.run(userId, 'Viagem de férias', 800000, inMonths(8), '#0ea5e9', 'plane', null, `${monthsAgo(4, 1)} 00:00:00`).lastInsertRowid);
const LAPTOP = Number(addGoal.run(userId, 'Notebook novo', 450000, inMonths(2), '#f59e0b', 'laptop', null, `${monthsAgo(5, 1)} 00:00:00`).lastInsertRowid);
// O saldo inicial da poupança já é reserva
contribute.run(RESERVE, 500000, monthsAgo(6, 1), 'Saldo que já estava na poupança', null);
for (let m = 4; m >= 0; m--) contribute.run(TRIP, m === 2 ? 50000 : 40000, monthsAgo(m, 8), '', null);
for (let m = 5; m >= 0; m--) contribute.run(LAPTOP, 75000, monthsAgo(m, 20 > now.getDate() && m === 0 ? now.getDate() : 20), '', null);

for (let i = 5; i >= 0; i--) {
  const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
  const ym = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const lastDay = i === 0 ? now.getDate() : new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const day = (n: number) => `${ym}-${pad(Math.min(n, lastDay))}`;

  if (Math.random() > 0.4) insert.run(userId, cats['Freelance'], 'income', rand(400, 1800), 'Projeto freelance', day(18), CHECKING);
  insert.run(userId, cats['Moradia'], 'expense', rand(150, 260), 'Conta de luz', day(12), CHECKING);
  for (let k = 0; k < 6; k++) {
    const market = k % 2 === 1;
    insert.run(userId, cats['Alimentação'], 'expense', rand(60, 320), market ? 'Mercado' : 'Restaurante', day(2 + k * 4), market ? CHECKING : CARD);
  }
  for (let k = 0; k < 4; k++) {
    const fuel = k % 2 === 1;
    insert.run(userId, cats['Transporte'], 'expense', rand(25, 90), fuel ? 'Combustível' : 'Uber', day(3 + k * 6), fuel ? CHECKING : CARD);
  }
  insert.run(userId, cats['Lazer'], 'expense', rand(80, 400), 'Cinema / passeio', day(20), CARD);
  if (Math.random() > 0.5) insert.run(userId, cats['Saúde'], 'expense', rand(50, 300), 'Farmácia', day(22), CARD);
  if (day(6) <= todayISO()) {
    const t = Number(transfer.run(userId, CHECKING, SAVINGS, 50000, 'Aporte: Reserva de emergência', day(6), null).lastInsertRowid);
    contribute.run(RESERVE, 50000, day(6), 'Reserva mensal', t);
  }
}

/* Lançamentos fixos como recorrências (geradas automaticamente até hoje) */
const first = new Date(now.getFullYear(), now.getMonth() - 5, 1);
const firstYm = `${first.getFullYear()}-${pad(first.getMonth() + 1)}`;
const recur = db.prepare(`
  INSERT INTO recurrences (user_id, category_id, type, amount_cents, description, frequency, start_date, end_date, account_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
recur.run(userId, cats['Salário'], 'income', 650000, 'Salário', 'monthly', `${firstYm}-05`, null, CHECKING);
recur.run(userId, cats['Moradia'], 'expense', 180000, 'Aluguel', 'monthly', `${firstYm}-10`, null, CHECKING);
recur.run(userId, cats['Moradia'], 'expense', 9990, 'Internet', 'monthly', `${firstYm}-15`, null, CARD);
recur.run(userId, cats['Educação'], 'expense', 29900, 'Curso online', 'monthly', `${firstYm}-08`, `${now.getFullYear() + 1}-${pad(now.getMonth() + 1)}-08`, CARD);
recur.run(userId, cats['Transporte'], 'expense', 2500, 'Estacionamento', 'weekly', `${firstYm}-03`, null, CHECKING);
materializeRecurrences(userId);

/* Paga, pela conta corrente, todas as faturas já vencidas */
const today = todayISO();
const sumInvoice = db.prepare(`
  SELECT COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_cents ELSE -amount_cents END), 0) AS total
  FROM transactions WHERE account_id = ? AND date BETWEEN ? AND ?
`);
for (let ym = invoiceMonthOf(`${firstYm}-01`, CARD_CLOSING); ; ym = addMonths(ym, 1)) {
  const p = invoicePeriod(ym, CARD_CLOSING, CARD_DUE);
  if (p.due > today) break;
  const { total } = sumInvoice.get(CARD, p.start, p.end) as any;
  if (Number(total) > 0) transfer.run(userId, CHECKING, CARD, total, `Fatura cartão ${ym}`, p.due, ym);
}

/* Orçamentos do mês atual */
const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
const budget = db.prepare('INSERT INTO budgets (user_id, category_id, month, limit_cents) VALUES (?, ?, ?, ?)');
budget.run(userId, cats['Alimentação'], month, 120000);
budget.run(userId, cats['Transporte'], month, 30000);
budget.run(userId, cats['Lazer'], month, 25000);
budget.run(userId, cats['Moradia'], month, 220000);

console.log(`Seed concluído. Login: ${EMAIL} / demo123`);
