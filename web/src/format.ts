const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const money = (v: number) => brl.format(v);

export const currentMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const monthLabel = (ym: string, style: 'short' | 'long' = 'short') => {
  const [y, m] = ym.split('-').map(Number);
  const label = new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: style, year: style === 'long' ? 'numeric' : '2-digit' });
  return label.replace('.', '').replace(' de ', ' ');
};

export const shiftMonth = (ym: string, delta: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const ACCOUNT_KIND_LABEL = {
  checking: 'Conta corrente', savings: 'Poupança', wallet: 'Carteira', investment: 'Investimento', credit_card: 'Cartão de crédito',
} as const;

export const INVOICE_STATUS_LABEL = { open: 'Aberta', closed: 'Fechada', paid: 'Paga', overdue: 'Vencida' } as const;

/** Mês (YYYY-MM) da fatura em que cai uma compra feita em `date` — espelha a regra do servidor. */
export const invoiceMonthOf = (date: string, closingDay: number) => {
  const ym = date.slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return Number(date.slice(8, 10)) <= Math.min(closingDay, last) ? ym : shiftMonth(ym, 1);
};

export const FREQUENCY_LABEL ={ weekly: 'Semanal', monthly: 'Mensal', yearly: 'Anual' } as const;

export const dateBR =(iso: string) => iso.split('-').reverse().join('/');

/** Aceita "1.234,56", "1234.56" ou "1234,5" */
export const parseMoney = (s: string) => {
  const clean = s.trim().replace(/[^\d,.-]/g, '');
  const normalized = clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean;
  return Number(normalized);
};
