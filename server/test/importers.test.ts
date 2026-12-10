// Testes das funções puras que leem extratos OFX e CSV.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCategorySuggester, detectDelimiter, isCardPayment, looksLikeOfx, parseAmount, parseCsv, parseDate, parseOfx } from '../src/importers.ts';

const sample = (name: string) => readFileSync(join(import.meta.dirname, '../../samples', name), 'utf8');

describe('valores', () => {
  const cases: [string, number][] = [
    ['1.234,56', 1234.56], ['1,234.56', 1234.56], ['R$ 12,00', 12], ['-87.40', -87.4],
    ['(45,00)', -45], ['150,00 D', -150], ['150,00 C', 150], ['1.500', 1500],
  ];
  for (const [raw, expected] of cases) {
    test(`lê "${raw}"`, () => assert.equal(parseAmount(raw), expected));
  }
  test('recusa texto', () => assert.equal(parseAmount('abc'), null));
});

describe('datas', () => {
  for (const raw of ['05/11/2026', '2026-11-05', '05/11/26']) {
    test(`lê ${raw}`, () => assert.equal(parseDate(raw), '2026-11-05'));
  }
  test('recusa uma data que não existe', () => assert.equal(parseDate('31/02/2026'), null));
});

describe('arquivos de exemplo', () => {
  test('OFX: todas as linhas viram lançamentos com identificador', () => {
    const content = sample('extrato-conta.ofx');
    assert.ok(looksLikeOfx(content));
    const { rows, errors } = parseOfx(content);
    assert.equal(errors.length, 0);
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => r.externalId && r.amount !== 0));
  });

  test('CSV: descobre as colunas pelo cabeçalho', () => {
    const { rows, errors } = parseCsv(sample('fatura-cartao.csv'), null);
    assert.equal(errors.length, 0);
    assert.deepEqual([rows[0].date, rows[0].description, rows[0].amount], ['2026-11-05', 'Ifood *Restaurante Sabor', 58.9]);
  });

  test('CSV com ponto e vírgula e campo entre aspas', () => {
    const content = 'Data;Descrição;Valor\n05/11/2026;"Mercado; bairro";-10,50';
    assert.equal(detectDelimiter(content), ';');
    const { rows } = parseCsv(content, null);
    assert.deepEqual([rows[0].description, rows[0].amount], ['Mercado; bairro', -10.5]);
  });
});

describe('sugestão de categoria', () => {
  const categories = [{ id: 1, name: 'Alimentação', type: 'expense' }, { id: 2, name: 'Lazer', type: 'expense' }];

  test('o histórico do usuário vale mais que a palavra-chave', () => {
    const suggest = buildCategorySuggester([{ description: 'Ifood', category_id: 2, type: 'expense' }], categories);
    assert.equal(suggest('Ifood', 'expense'), 2);
  });

  test('sem histórico, usa a palavra-chave', () => {
    assert.equal(buildCategorySuggester([], categories)('IFOOD *loja', 'expense'), 1);
  });

  test('reconhece o pagamento da fatura', () => {
    assert.ok(isCardPayment('Pagamento recebido'));
    assert.ok(!isCardPayment('Mercado'));
  });
});
