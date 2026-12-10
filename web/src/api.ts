export type TxType = 'income' | 'expense';

export interface User { id: number; name: string; email: string }
export interface Category { id: number; name: string; type: TxType; color: string }
export interface Transaction {
  id: number; type: TxType; amount: number; description: string; date: string;
  categoryId: number | null; categoryName: string | null; categoryColor: string | null;
  recurrenceId: number | null;
  accountId: number; accountName: string | null; accountKind: AccountKind | null;
}

export type AccountKind = 'checking' | 'savings' | 'wallet' | 'investment' | 'credit_card';
export type InvoiceStatus = 'open' | 'closed' | 'paid' | 'overdue';
export interface InvoiceSummary {
  month: string; start: string; end: string; due: string;
  total: number; paid: number; remaining: number; status: InvoiceStatus;
}
export interface Invoice extends InvoiceSummary {
  items: { id: number; type: TxType; amount: number; description: string; date: string; categoryName: string | null; categoryColor: string | null }[];
}
export interface Account {
  id: number; name: string; kind: AccountKind; color: string; archived: boolean;
  initialBalance: number; balance: number;
  // só cartão
  closingDay?: number; dueDay?: number; creditLimit?: number | null; used?: number; available?: number | null;
  currentInvoice?: InvoiceSummary; lastInvoice?: InvoiceSummary;
}
export interface AccountInput {
  name: string; kind: AccountKind; color: string; initialBalance: number; archived: boolean;
  creditLimit: number | null; closingDay: number | null; dueDay: number | null;
}
export interface Transfer {
  id: number; amount: number; date: string; description: string; invoiceMonth: string | null;
  fromAccountId: number; fromName: string; fromColor: string; toAccountId: number; toName: string; toColor: string;
}
export interface TransferInput {
  fromAccountId: number; toAccountId: number; amount: number; date: string; description: string; invoiceMonth: string | null;
}

export interface CsvMapping { date: number; description: number; amount: number | null; credit: number | null; debit: number | null }
export type ImportRowStatus = 'new' | 'duplicate' | 'possible_duplicate' | 'payment';
export interface ImportRow {
  key: number; line: number; date: string; description: string; amount: number; type: TxType;
  externalId: string | null; categoryId: number | null; status: ImportRowStatus;
  match: { date: string; description: string } | null; include: boolean;
}
export interface ImportPreview {
  format: 'ofx' | 'csv'; headers: string[]; sample: string[][]; mapping: CsvMapping | null; inverted: boolean;
  rows: ImportRow[]; errors: { line: number; message: string }[];
}
export interface ImportRecord {
  id: number; fileName: string; format: string; createdAt: string; accountName: string;
  count: number; firstDate: string | null; lastDate: string | null;
}

export type GoalIcon = 'piggy' | 'shield' | 'plane' | 'home' | 'car' | 'graduation' | 'gift' | 'laptop' | 'heart' | 'baby';
export type GoalStatus = 'completed' | 'on_track' | 'behind' | 'overdue' | 'no_deadline' | 'not_started';
export interface Goal {
  id: number; name: string; targetDate: string | null; color: string; icon: GoalIcon;
  accountId: number | null; accountName: string | null; archived: boolean; createdAt: string; contributions: number;
  target: number; saved: number; remaining: number; percent: number; pace: number;
  monthlyNeeded: number | null; monthsLeft: number | null; status: GoalStatus; projectedDate: string | null;
}
export interface GoalInput {
  name: string; target: number; targetDate: string | null; color: string; icon: GoalIcon; accountId: number | null; archived: boolean;
}
export interface Contribution {
  id: number; amount: number; date: string; note: string; transferId: number | null; fromAccountName: string | null;
}

export type Frequency = 'weekly' | 'monthly' | 'yearly';
export interface Recurrence {
  id: number; type: TxType; amount: number; description: string; frequency: Frequency;
  startDate: string; endDate: string | null; active: boolean; generated: number; nextDate: string | null;
  categoryId: number | null; categoryName: string | null; categoryColor: string | null;
  accountId: number; accountName: string | null;
}
export interface RecurrenceInput extends TxInput { frequency: Frequency; endDate: string | null }
export interface RecurrenceUpdate { amount: number; description: string; categoryId: number | null; endDate: string | null; active: boolean; accountId: number }
export interface Budget {
  id: number; categoryId: number; categoryName: string; categoryColor: string;
  month: string; limit: number; spent: number; percent: number;
}
export interface Dashboard {
  month: string; income: number; expense: number; balance: number; accumulatedBalance: number;
  budget: { limit: number; spent: number; percent: number | null };
  alerts: Budget[];
  byCategory: { name: string; color: string; total: number }[];
  monthly: { month: string; income: number; expense: number }[];
}

const TOKEN_KEY = 'financas.token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  if (res.status === 401 && token) onUnauthorized();
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? `Erro ${res.status}`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const qs = (p: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
};

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const api = {
  register: (b: { name: string; email: string; password: string }) => request<{ token: string; user: User }>('/auth/register', json('POST', b)),
  login: (b: { email: string; password: string }) => request<{ token: string; user: User }>('/auth/login', json('POST', b)),
  me: () => request<User>('/me'),
  changePassword: (b: { currentPassword: string; newPassword: string }) => request<{ token: string }>('/me/password', json('PUT', b)),
  deleteMe: (password: string) => request<void>('/me', json('DELETE', { password })),

  categories: () => request<Category[]>('/categories'),
  createCategory: (b: Omit<Category, 'id'>) => request<Category>('/categories', json('POST', b)),
  updateCategory: ({ id, ...b }: Category) => request<Category>(`/categories/${id}`, json('PUT', b)),
  deleteCategory: (id: number) => request<void>(`/categories/${id}`, { method: 'DELETE' }),

  transactions: (f: TxFilters) => request<Transaction[]>(`/transactions${qs({ ...f })}`),
  saveTransaction: (b: TxInput, id?: number) => request(id ? `/transactions/${id}` : '/transactions', json(id ? 'PUT' : 'POST', b)),
  deleteTransaction: (id: number) => request<void>(`/transactions/${id}`, { method: 'DELETE' }),
  exportCsv: async (f: TxFilters) => {
    const res = await fetch(`/api/transactions/export${qs({ ...f })}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error('Falha ao exportar');
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: `transacoes-${f.month ?? 'todas'}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  },

  accounts: () => request<Account[]>('/accounts'),
  saveAccount: (b: AccountInput, id?: number) => request<Account>(id ? `/accounts/${id}` : '/accounts', json(id ? 'PUT' : 'POST', b)),
  deleteAccount: (id: number) => request<void>(`/accounts/${id}`, { method: 'DELETE' }),
  invoice: (accountId: number, month?: string) => request<Invoice>(`/accounts/${accountId}/invoice${qs({ month })}`),
  transfers: (limit = 20) => request<Transfer[]>(`/transfers${qs({ limit })}`),
  createTransfer: (b: TransferInput) => request('/transfers', json('POST', b)),
  deleteTransfer: (id: number) => request<void>(`/transfers/${id}`, { method: 'DELETE' }),

  goals: () => request<Goal[]>('/goals'),
  saveGoal: (b: GoalInput, id?: number) => request<Goal>(id ? `/goals/${id}` : '/goals', json(id ? 'PUT' : 'POST', b)),
  deleteGoal: (id: number) => request<void>(`/goals/${id}`, { method: 'DELETE' }),
  contributions: (goalId: number) => request<Contribution[]>(`/goals/${goalId}/contributions`),
  contribute: (goalId: number, b: { amount: number; date: string; note: string; fromAccountId: number | null }) =>
    request<{ id: number; goal: Goal }>(`/goals/${goalId}/contributions`, json('POST', b)),
  deleteContribution: (goalId: number, id: number) => request<Goal>(`/goals/${goalId}/contributions/${id}`, { method: 'DELETE' }),

  importPreview:(b: { accountId: number; fileName: string; content: string; mapping?: CsvMapping | null; invert?: boolean | null }) =>
    request<ImportPreview>('/import/preview', json('POST', b)),
  importCommit: (b: { accountId: number; fileName: string; format: 'ofx' | 'csv'; rows: Array<Pick<ImportRow, 'date' | 'description' | 'amount' | 'type' | 'categoryId' | 'externalId'>> }) =>
    request<{ importId: number | null; inserted: number; skipped: number }>('/import/commit', json('POST', b)),
  imports: () => request<ImportRecord[]>('/imports'),
  undoImport: (id: number) => request<{ removed: number }>(`/imports/${id}`, { method: 'DELETE' }),

  recurrences: () => request<Recurrence[]>('/recurrences'),
  createRecurrence: (b: RecurrenceInput) => request<Recurrence>('/recurrences', json('POST', b)),
  updateRecurrence: (id: number, b: RecurrenceUpdate) => request<Recurrence>(`/recurrences/${id}`, json('PUT', b)),
  deleteRecurrence: (id: number) => request<void>(`/recurrences/${id}`, { method: 'DELETE' }),

  budgets: (month: string) => request<Budget[]>(`/budgets${qs({ month })}`),
  saveBudget: (b: { categoryId: number; month: string; limit: number }) => request<Budget[]>('/budgets', json('PUT', b)),
  deleteBudget: (id: number) => request<void>(`/budgets/${id}`, { method: 'DELETE' }),

  dashboard: (month: string) => request<Dashboard>(`/dashboard${qs({ month })}`),
};

export interface TxFilters { month?: string; type?: TxType | ''; categoryId?: number | ''; accountId?: number | ''; q?: string }
export interface TxInput { type: TxType; amount: number; description: string; date: string; categoryId: number | null; accountId: number }
