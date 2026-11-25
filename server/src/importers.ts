// Parsers de extrato bancário (OFX e CSV). Funções puras, sem acesso ao banco.

export interface ParsedRow {
  line: number;          // linha (CSV) ou posição (OFX) de origem, para mensagens de erro
  date: string;          // YYYY-MM-DD
  description: string;
  amount: number;        // com sinal: negativo = saída
  externalId: string | null;
}

export interface ParseResult {
  rows: ParsedRow[];
  errors: { line: number; message: string }[];
}

/* ───────────── Números e datas ───────────── */

/** Aceita "1.234,56", "1,234.56", "-1234.56", "R$ 12,00", "(45,00)", "12,00 D". */
export function parseAmount(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (/\s*[Dd]$/.test(s)) { negative = true; s = s.replace(/\s*[Dd]$/, ''); }
  else if (/\s*[Cc]$/.test(s)) s = s.replace(/\s*[Cc]$/, '');
  s = s.replace(/R\$|\s/g, '');
  if (s.startsWith('-')) { negative = !negative; s = s.slice(1); }
  else if (s.startsWith('+')) s = s.slice(1);
  if (s.endsWith('-')) { negative = !negative; s = s.slice(0, -1); }
  if (!/^[\d.,]+$/.test(s)) return null;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // o separador que aparece por último é o decimal
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, ''); // "1.500" e "1.234.567" → separador de milhar (padrão BR)
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.round((negative ? -n : n) * 100) / 100;
}

const validDate = (y: number, m: number, d: number) => {
  if (m < 1 || m > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > last) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/** Aceita dd/mm/aaaa, dd/mm/aa, dd-mm-aaaa, aaaa-mm-dd e aaaammdd (OFX). */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return validDate(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return validDate(y, +m[2], +m[1]);
  }
  m = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (m) return validDate(+m[1], +m[2], +m[3]);
  return null;
}

/* ───────────── OFX ───────────── */

export const looksLikeOfx = (content: string) => /<OFX>|OFXHEADER|<STMTTRN>/i.test(content);

/** OFX 1.x (SGML, sem tags de fechamento nos campos) e 2.x (XML). */
export function parseOfx(content: string): ParseResult {
  const rows: ParsedRow[] = [];
  const errors: ParseResult['errors'] = [];
  const blocks = content.match(/<STMTTRN>[\s\S]*?(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi) ?? [];
  const field = (block: string, tag: string) => {
    const m = block.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i'));
    return m ? decodeEntities(m[1].trim()) : '';
  };

  blocks.forEach((block, i) => {
    const date = parseDate(field(block, 'DTPOSTED'));
    const amount = parseAmount(field(block, 'TRNAMT'));
    const description = [field(block, 'NAME'), field(block, 'MEMO')].filter(Boolean)
      .filter((v, idx, arr) => arr.indexOf(v) === idx).join(' - ') || field(block, 'TRNTYPE') || 'Sem descrição';
    if (!date) return errors.push({ line: i + 1, message: 'Data inválida' });
    if (amount === null || amount === 0) return errors.push({ line: i + 1, message: 'Valor inválido' });
    rows.push({ line: i + 1, date, amount, description: clean(description), externalId: field(block, 'FITID') || null });
  });

  if (!blocks.length) errors.push({ line: 0, message: 'Nenhuma transação (<STMTTRN>) encontrada no OFX' });
  return { rows, errors };
}

const decodeEntities = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");

const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 200);

/* ───────────── CSV ───────────── */

export interface CsvMapping {
  date: number;
  description: number;
  amount: number | null;   // coluna única com sinal…
  credit: number | null;   // …ou colunas separadas de entrada/saída
  debit: number | null;
}

/** Divide o CSV em linhas e campos, respeitando aspas. */
export function splitCsv(content: string, delimiter: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (quoted) {
      if (c === '"' && content[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && content[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim())) out.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) out.push(row);
  return out;
}

export function detectDelimiter(content: string) {
  const sample = content.split(/\r?\n/).slice(0, 10).join('\n');
  const count = (d: string) => sample.split(d).length - 1;
  return [';', ',', '\t', '|'].sort((a, b) => count(b) - count(a))[0];
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Adivinha as colunas pelo nome do cabeçalho; se não houver cabeçalho, pelo conteúdo. */
export function detectMapping(header: string[], sample: string[][]): CsvMapping {
  const h = header.map(norm);
  const taken: number[] = [];
  const find = (...keys: string[]) => {
    const i = h.findIndex((col, idx) => !taken.includes(idx) && keys.some((k) => col === k || col.includes(k)));
    if (i < 0) return null;
    taken.push(i);
    return i;
  };
  let date = find('data', 'date');
  const credit = find('credito', 'entrada', 'credit');
  const debit = find('debito', 'saida', 'debit');
  let amount = find('valor', 'amount', 'value', 'quantia', 'montante');
  let description = find('descricao', 'description', 'historico', 'lancamento', 'title', 'titulo', 'memo', 'estabelecimento', 'detalhe');

  // Sem cabeçalho reconhecível: olha o conteúdo das primeiras linhas.
  const cols = Math.max(header.length, ...sample.map((r) => r.length));
  const colWhere = (pred: (v: string) => boolean, exclude: (number | null)[]) => {
    for (let c = 0; c < cols; c++) {
      if (exclude.includes(c)) continue;
      const vals = sample.map((r) => r[c] ?? '').filter((v) => v.trim());
      if (vals.length && vals.filter(pred).length / vals.length >= 0.8) return c;
    }
    return null;
  };
  date ??= colWhere((v) => parseDate(v) !== null, []);
  if (amount === null && credit === null && debit === null) amount = colWhere((v) => parseAmount(v) !== null && /\d/.test(v), [date]);
  description ??= colWhere((v) => /[a-zA-Z]{3}/.test(v), [date, amount, credit, debit]);

  // Uma coluna "Valor" com sinal tem prioridade; senão, usa as colunas de crédito/débito.
  if (amount !== null || (credit === null && debit === null)) {
    return { date: date ?? 0, description: description ?? 1, amount: amount ?? 2, credit: null, debit: null };
  }
  return { date: date ?? 0, description: description ?? 1, amount: null, credit, debit };
}

export function parseCsv(content: string, mapping?: CsvMapping | null) {
  const delimiter = detectDelimiter(content);
  const table = splitCsv(content, delimiter);
  if (!table.length) return { headers: [], mapping: null, sample: [], rows: [], errors: [{ line: 0, message: 'Arquivo vazio' }] };

  // Primeira linha é cabeçalho se não tiver data válida em nenhuma coluna.
  const hasHeader = !table[0].some((v) => parseDate(v) !== null);
  const headers = hasHeader ? table[0].map((v) => v.trim()) : table[0].map((_, i) => `Coluna ${i + 1}`);
  const body = hasHeader ? table.slice(1) : table;
  const map = mapping ?? detectMapping(hasHeader ? headers : [], body.slice(0, 20));

  const rows: ParsedRow[] = [];
  const errors: ParseResult['errors'] = [];
  body.forEach((r, i) => {
    const line = i + (hasHeader ? 2 : 1);
    const date = parseDate(r[map.date] ?? '');
    let amount: number | null = null;
    if (map.amount !== null) amount = parseAmount(r[map.amount] ?? '');
    else {
      const c = map.credit !== null ? parseAmount(r[map.credit] ?? '') : null;
      const d = map.debit !== null ? parseAmount(r[map.debit] ?? '') : null;
      if (c || d) amount = Math.abs(c ?? 0) - Math.abs(d ?? 0);
    }
    const description = clean(r[map.description] ?? '');
    if (!date) return errors.push({ line, message: `Data inválida: "${r[map.date] ?? ''}"` });
    if (amount === null || amount === 0) return errors.push({ line, message: 'Valor inválido ou zero' });
    rows.push({ line, date, amount, description: description || 'Sem descrição', externalId: null });
  });

  return { headers, mapping: map, sample: body.slice(0, 3), rows, errors };
}

/* ───────────── Sugestão de categoria ───────────── */

export const normalizeDescription = (s: string) =>
  norm(s).replace(/\d+/g, ' ').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Palavras-chave → nome da categoria padrão. Só usado quando o histórico não ajuda. */
const KEYWORDS: Array<[RegExp, string]> = [
  [/\b(ifood|rappi|restaurante|lanchonete|padaria|mercado|supermerc|atacad|acougue|hortifruti|pizza|burger|lanche|cafe)/, 'Alimentação'],
  [/\b(uber|99app|99 pop|taxi|posto|combust|gasolina|estacion|metro|onibus|bilhete|pedagio|sem parar)/, 'Transporte'],
  [/\b(farmac|drogaria|droga|hospital|clinica|laborat|odonto|medic|consulta)/, 'Saúde'],
  [/\b(cinema|netflix|spotify|steam|ingresso|show|teatro|prime video|disney|hbo|bar )/, 'Lazer'],
  [/\b(aluguel|condominio|energia|luz|agua|saneamento|gas |internet|telefon|iptu)/, 'Moradia'],
  [/\b(curso|escola|faculdade|universidade|livraria|udemy|alura|mensalidade)/, 'Educação'],
  [/\b(salario|folha|proventos|pagto sal)/, 'Salário'],
];

export function buildCategorySuggester(
  history: Array<{ description: string; category_id: number | null; type: string }>,
  categories: Array<{ id: number; name: string; type: string }>,
) {
  const exact = new Map<string, number>();
  const firstWord = new Map<string, Map<number, number>>();
  for (const h of history) {
    if (h.category_id == null) continue;
    const key = `${h.type}|${normalizeDescription(h.description)}`;
    if (!exact.has(key)) exact.set(key, h.category_id); // histórico vem do mais recente
    const w = normalizeDescription(h.description).split(' ')[0];
    if (w && w.length >= 4) {
      const k = `${h.type}|${w}`;
      const counts = firstWord.get(k) ?? new Map();
      counts.set(h.category_id, (counts.get(h.category_id) ?? 0) + 1);
      firstWord.set(k, counts);
    }
  }
  const byName = new Map(categories.map((c) => [`${c.type}|${c.name}`, c.id]));

  return (description: string, type: 'income' | 'expense'): number | null => {
    const n = normalizeDescription(description);
    const hit = exact.get(`${type}|${n}`);
    if (hit) return hit;
    const w = n.split(' ')[0];
    const counts = firstWord.get(`${type}|${w}`);
    if (counts) return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    for (const [re, name] of KEYWORDS) {
      if (re.test(` ${n} `)) {
        const id = byName.get(`${type}|${name}`);
        if (id) return id;
      }
    }
    return null;
  };
}

/** Linha de extrato de cartão que é o pagamento da fatura (já registrado como transferência). */
export const isCardPayment = (description: string) =>
  /pagamento (recebido|efetuado|de fatura|fatura)|pgto fatura|pagamento$/.test(normalizeDescription(description));
