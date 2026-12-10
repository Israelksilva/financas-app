import { useCallback, useEffect, useRef, useState } from 'react';
import { CreditCard, Download, Landmark, Pencil, Plus, Receipt, Repeat, Search, Trash2 } from 'lucide-react';
import { api, type Account, type Category, type Transaction, type TxFilters } from '../api';
import { dateBR, money } from '../format';
import TransactionModal from '../components/TransactionModal';
import { EmptyState, Skeleton, useFeedback } from '../components/ui';

export default function TransactionsPage({ month }: { month: string }) {
  const [items, setItems] = useState<Transaction[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [filters, setFilters] = useState<Omit<TxFilters, 'month'>>({ type: '', categoryId: '', accountId: '', q: '' });
  const [editing, setEditing] = useState<Transaction | 'new' | null>(null);
  const { confirm, toast } = useFeedback();

  const latest = useRef(0);
  const load = useCallback(() => {
    const id = ++latest.current; // descarta respostas de filtros antigos
    api.transactions({ ...filters, month })
      .then((list) => { if (id === latest.current) setItems(list); })
      .catch((e) => toast(e.message, 'error'));
  }, [filters, month, toast]);

  useEffect(() => { api.categories().then(setCategories); api.accounts().then(setAccounts); }, []);
  useEffect(() => {
    const t = setTimeout(load, 200); // debounce da busca
    return () => clearTimeout(t);
  }, [load]);

  const remove = async (t: Transaction) => {
    const ok = await confirm({ title: 'Excluir transação?', message: <>“{t.description}” de {money(t.amount)} será removida permanentemente.</>, confirmLabel: 'Excluir' });
    if (!ok) return;
    try {
      await api.deleteTransaction(t.id);
      toast('Transação excluída');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
    load();
  };

  const list = items ?? [];
  const income = list.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const expense = list.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  const filtered = Boolean(filters.q || filters.type || filters.categoryId || filters.accountId);

  return (
    <>
      <div className="toolbar">
        <div className="search">
          <Search size={16} />
          <input placeholder="Buscar descrição…" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} aria-label="Buscar" />
        </div>
        <select value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value as TxFilters['type'] })} aria-label="Tipo">
          <option value="">Todos os tipos</option>
          <option value="income">Entradas</option>
          <option value="expense">Saídas</option>
        </select>
        <select value={filters.categoryId} onChange={(e) => setFilters({ ...filters, categoryId: e.target.value ? Number(e.target.value) : '' })} aria-label="Categoria">
          <option value="">Todas as categorias</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={filters.accountId} onChange={(e) => setFilters({ ...filters, accountId: e.target.value ? Number(e.target.value) : '' })} aria-label="Conta">
          <option value="">Todas as contas</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <div className="grow" />
        <button className="btn ghost" onClick={() => api.exportCsv({ ...filters, month }).then(() => toast('CSV exportado')).catch((e) => toast(e.message, 'error'))}>
          <Download size={16} />Exportar
        </button>
        <button className="btn primary" onClick={() => setEditing('new')}><Plus size={16} />Nova transação</button>
      </div>

      <div className="card table-wrap">
        {!items ? <div style={{ padding: 20 }}><Skeleton h={240} /></div> : list.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title={filtered ? 'Nada encontrado com esses filtros' : 'Nenhuma transação neste mês'}
            text={filtered ? 'Tente limpar a busca ou os filtros.' : 'Registre a primeira entrada ou saída.'}
            action={!filtered && <button className="btn primary" onClick={() => setEditing('new')}><Plus size={16} />Nova transação</button>}
          />
        ) : (
          <table className="cards-sm">
            <thead>
              <tr><th>Data</th><th>Descrição</th><th>Categoria</th><th className="hide-sm">Conta</th><th className="right">Valor</th><th /></tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id}>
                  <td className="num muted c-date">{dateBR(t.date)}</td>
                  <td className="c-desc" style={{ fontWeight: 500 }}>
                    {t.description}
                    {t.recurrenceId && <Repeat size={13} className="recur" aria-label="Recorrente" />}
                  </td>
                  <td className="c-cat">
                    {t.categoryName
                      ? <span className="pill"><span className="dot" style={{ background: t.categoryColor ?? undefined }} />{t.categoryName}</span>
                      : <span className="muted">—</span>}
                  </td>
                  <td className="muted hide-sm">
                    <span className="chip">
                      {t.accountKind === 'credit_card' ? <CreditCard size={14} /> : <Landmark size={14} />}
                      {t.accountName ?? '—'}
                    </span>
                  </td>
                  <td className={`right num amount c-value ${t.type === 'income' ? 'in' : ''}`}>
                    {t.type === 'income' ? '+' : '−'} {money(t.amount)}
                  </td>
                  <td className="right actions c-actions">
                    <button className="btn subtle sm icon" onClick={() => setEditing(t)} aria-label="Editar" title="Editar"><Pencil size={15} /></button>
                    <button className="btn subtle sm icon danger" onClick={() => remove(t)} aria-label="Excluir" title="Excluir"><Trash2 size={15} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3} className="muted">{list.length} transações</td>
                <td className="hide-sm" />
                <td className="right num">
                  <span className="pos">+{money(income)}</span> <span className="muted">·</span> −{money(expense)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        )}
      </div>

      {editing && (
        <TransactionModal
          categories={categories}
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); toast(editing === 'new' ? 'Transação criada' : 'Transação atualizada'); load(); }}
        />
      )}
    </>
  );
}
