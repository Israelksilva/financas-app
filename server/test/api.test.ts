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

describe('recorrências', () => {
  test('lança as ocorrências vencidas, mantendo o dia 31 nos meses que o têm', async () => {
    const r = await call('POST', '/recurrences', tx({ description: 'Aluguel', date: '2025-01-31', frequency: 'monthly', endDate: '2025-04-30' }));
    assert.equal(r.status, 201);
    const dates: string[] = [];
    for (const month of ['2025-01', '2025-02', '2025-03', '2025-04']) {
      const list = (await call('GET', `/transactions?month=${month}&q=Aluguel`)).data;
      dates.push(...list.map((t: { date: string }) => t.date));
    }
    assert.deepEqual(dates, ['2025-01-31', '2025-02-28', '2025-03-31', '2025-04-30']);
  });

  test('não recria uma ocorrência excluída', async () => {
    const [feb] = (await call('GET', '/transactions?month=2025-02&q=Aluguel')).data;
    await call('DELETE', `/transactions/${feb.id}`);
    assert.equal((await call('GET', '/transactions?month=2025-02&q=Aluguel')).data.length, 0);
  });
});

describe('importação de extrato', () => {
  const content = 'data;descricao;valor\n05/05/2025;Padaria;-12,50';

  test('não duplica na segunda importação e permite desfazer', async () => {
    const preview = (await call('POST', '/import/preview', { accountId, content })).data;
    assert.equal(preview.rows[0].status, 'new');
    const rows = preview.rows.map((r: any) => ({ date: r.date, description: r.description, amount: r.amount, type: r.type, categoryId: r.categoryId, externalId: r.externalId }));
    const first = (await call('POST', '/import/commit', { accountId, format: 'csv', rows })).data;
    assert.equal(first.inserted, 1);
    assert.equal((await call('POST', '/import/preview', { accountId, content })).data.rows[0].status, 'duplicate');
    assert.equal((await call('DELETE', `/imports/${first.importId}`)).data.removed, 1);
  });
});

// Fica por último: troca a senha e apaga o usuário usado nos testes acima.
describe('minha conta', () => {
  test('troca de senha exige a atual e encerra as sessões antigas', async () => {
    assert.equal((await call('PUT', '/me/password', { currentPassword: 'errada', newPassword: 'novasenha' })).status, 400);
    const old = token;
    const r = await call('PUT', '/me/password', { currentPassword: '123456', newPassword: 'novasenha' });
    assert.equal(r.status, 200);
    assert.equal((await call('GET', '/me')).status, 401);
    token = r.data.token;
    assert.notEqual(token, old);
    assert.equal((await call('GET', '/me')).status, 200);
  });

  test('excluir a conta apaga os dados e invalida o token', async () => {
    assert.equal((await call('DELETE', '/me', { password: 'errada' })).status, 400);
    assert.equal((await call('DELETE', '/me', { password: 'novasenha' })).status, 204);
    assert.equal((await call('GET', '/transactions')).status, 401);
    token = '';
    assert.equal((await call('POST', '/auth/login', { email: 'teste@teste.com', password: 'novasenha' })).status, 401);
  });
});
