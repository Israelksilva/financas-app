// Testes de ponta a ponta da API, com um banco SQLite temporário.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 4300 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}/api`;
const dir = mkdtempSync(join(tmpdir(), 'financas-test-'));
let server: ChildProcess;
let token = '';
let accountId = 0;
const cat: Record<'income' | 'expense', number> = { income: 0, expense: 0 };

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
  return { status: res.status, data };
}

const tx = (extra: object = {}) => ({
  type: 'expense', amount: 10, description: 'Mercado', date: '2026-03-10', categoryId: cat.expense, accountId, ...extra,
});

before(async () => {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, '../src/index.ts')], {
    env: { ...process.env, NODE_ENV: 'test', API_PORT: String(PORT), DB_PATH: join(dir, 'test.db') },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${BASE}/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const r = await call('POST', '/auth/register', { name: 'Teste', email: 'teste@teste.com', password: '123456' });
  token = r.data.token;
  accountId = (await call('GET', '/accounts')).data[0].id;
  const categories = (await call('GET', '/categories')).data as { id: number; type: 'income' | 'expense' }[];
  for (const c of categories) cat[c.type] ||= c.id;
});

after(async () => {
  const exited = new Promise((r) => server.once('exit', r));
  server.kill();
  await exited;
  rmSync(dir, { recursive: true, force: true });
});

describe('autenticação', () => {
  test('rotas protegidas exigem token', async () => {
    const res = await fetch(`${BASE}/transactions`);
    assert.equal(res.status, 401);
  });
});

describe('validação de lançamentos', () => {
  for (const date of ['2026-02-31', '2026-13-01', '0001-01-01', '10/03/2026']) {
    test(`recusa a data ${date}`, async () => {
      assert.equal((await call('POST', '/transactions', tx({ date }))).status, 400);
    });
  }

  test('aceita 29/02 em ano bissexto', async () => {
    assert.equal((await call('POST', '/transactions', tx({ date: '2028-02-29' }))).status, 201);
  });

  test('recusa valor menor que um centavo', async () => {
    assert.equal((await call('POST', '/transactions', tx({ amount: 0.001 }))).status, 400);
  });

  test('recusa categoria de entrada em uma saída', async () => {
    assert.equal((await call('POST', '/transactions', tx({ categoryId: cat.income }))).status, 400);
  });

  test('recusa orçamento em categoria de entrada', async () => {
    assert.equal((await call('PUT', '/budgets', { categoryId: cat.income, month: '2026-03', limit: 100 })).status, 400);
  });
});

describe('categorias', () => {
  test('permite renomear, mas não trocar o tipo', async () => {
    const path = `/categories/${cat.expense}`;
    assert.equal((await call('PUT', path, { name: 'Casa', type: 'expense', color: '#000000' })).status, 200);
    assert.equal((await call('PUT', path, { name: 'Casa', type: 'income', color: '#000000' })).status, 400);
  });
});

describe('exportação CSV', () => {
  test('neutraliza descrições que o Excel executaria como fórmula', async () => {
    await call('POST', '/transactions', tx({ description: '=1+1', date: '2026-04-01' }));
    const { data } = await call('GET', '/transactions/export?month=2026-04');
    assert.match(data, /;"'=1\+1";/);
  });
});

describe('metas', () => {
  test('excluir um aporte não pode deixar o saldo negativo', async () => {
    const goal = (await call('POST', '/goals', { name: 'Viagem', target: 100 })).data;
    const path = `/goals/${goal.id}/contributions`;
    const deposit = (await call('POST', path, { amount: 50, date: '2026-03-01' })).data;
    await call('POST', path, { amount: -40, date: '2026-03-02' });
    assert.equal((await call('DELETE', `${path}/${deposit.id}`)).status, 400);
  });
});

describe('cartão de crédito', () => {
  test('compra depois do fechamento cai na fatura seguinte', async () => {
    const card = (await call('POST', '/accounts', { name: 'Cartão', kind: 'credit_card', closingDay: 3, dueDay: 10 })).data;
    await call('POST', '/transactions', tx({ accountId: card.id, date: '2026-03-04', amount: 25 }));
    assert.equal((await call('GET', `/accounts/${card.id}/invoice?month=2026-03`)).data.total, 0);
    assert.equal((await call('GET', `/accounts/${card.id}/invoice?month=2026-04`)).data.total, 25);
  });
});
