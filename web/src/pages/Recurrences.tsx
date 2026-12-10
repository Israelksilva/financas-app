import { useEffect, useState, type FormEvent } from 'react';
import { api, type Account, type Category, type Recurrence } from '../api';
import { FREQUENCY_LABEL, dateBR, money, parseMoney } from '../format';
import TransactionModal from '../components/TransactionModal';
import { CalendarClock, Pause, Pencil, PiggyBank, Play, Plus, Repeat, Trash2, TrendingDown, TrendingUp, X } from 'lucide-react';
import { EmptyState, StatCard, useFeedback, useEscape } from '../components/ui';

/** Valor equivalente por mês, para o resumo. */
const perMonth = (r: Recurrence) => (r.frequency === 'weekly' ? (r.amount * 52) / 12 : r.frequency === 'yearly' ? r.amount / 12 : r.amount);

export default function RecurrencesPage() {
  const [items, setItems] = useState<Recurrence[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Recurrence | null>(null);
  const { confirm, toast } = useFeedback();

  const load = () => api.recurrences().then(setItems).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); api.categories().then(setCategories); }, []);

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    try { await fn(); toast(okMsg); await load(); } catch (e) { toast((e as Error).message, 'error'); }
  };

  const toggle = (r: Recurrence) => run(() => api.updateRecurrence(r.id, {
    amount: r.amount, description: r.description, categoryId: r.categoryId, endDate: r.endDate, active: !r.active, accountId: r.accountId,
  }), r.active ? `“${r.description}” pausada` : `“${r.description}” retomada`);

  const remove = async (r: Recurrence) => {
    const ok = await confirm({ title: `Excluir “${r.description}”?`, message: 'Os próximos lançamentos não serão mais criados. As transações já lançadas são mantidas.', confirmLabel: 'Excluir' });
    if (ok) run(() => api.deleteRecurrence(r.id), 'Recorrência excluída');
  };

  const active = items.filter((r) => r.active && r.nextDate);
  const monthlyIncome = active.filter((r) => r.type === 'income').reduce((s, r) => s + perMonth(r), 0);
  const monthlyExpense = active.filter((r) => r.type === 'expense').reduce((s, r) => s + perMonth(r), 0);
  const free = monthlyIncome - monthlyExpense;

  return (
    <>
      <section className="kpis">
        <StatCard label="Entradas fixas / mês" value={money(monthlyIncome)} icon={TrendingUp} tone="pos" />
        <StatCard label="Saídas fixas / mês" value={money(monthlyExpense)} icon={TrendingDown} tone="neg" />
        <StatCard label="Sobra fixa / mês" value={money(free)} icon={PiggyBank} tone={free >= 0 ? 'brand' : 'neg'} foot="Semanais ×52/12, anuais ÷12" />
      </section>

      <div className="toolbar">
        <span className="hint" style={{ border: 0, background: 'none', padding: 0 }}><CalendarClock size={15} />Os lançamentos são criados automaticamente quando a data chega.</span>
        <div className="grow" />
        <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} />Nova recorrência</button>
      </div>

      <div className="card table-wrap">
        {items.length === 0 ? (
          <EmptyState
            icon={Repeat} title="Nenhuma recorrência"
            text="Crie aqui ou marque “Repetir” ao lançar uma transação: salário, aluguel, assinaturas…"
            action={<button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} />Nova recorrência</button>}
          />
        ) : (
          <table className="cards-sm">
            <thead>
              <tr><th>Descrição</th><th>Categoria</th><th>Frequência</th><th>Próxima</th><th className="right">Valor</th><th /></tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id} className={r.active ? '' : 'paused'}>
                  <td className="c-desc" style={{ fontWeight: 500 }}>
                    {r.description}
                    {!r.active && <span className="badge" style={{ marginLeft: 8 }}><Pause size={10} />pausada</span>}
                    {!r.nextDate && <span className="badge" style={{ marginLeft: 8 }}>encerrada</span>}
                  </td>
                  <td className="c-cat">
                    {r.categoryName
                      ? <span className="pill"><span className="dot" style={{ background: r.categoryColor ?? undefined }} />{r.categoryName}</span>
                      : <span className="muted">—</span>}
                  </td>
                  <td className="c-date">{FREQUENCY_LABEL[r.frequency]}<div className="muted small">{r.accountName}{r.endDate && ` · até ${dateBR(r.endDate)}`}</div></td>
                  <td className="num c-next">{r.active && r.nextDate ? <><span className="only-sm muted">Próxima: </span>{dateBR(r.nextDate)}</> : <span className="muted">—</span>}</td>
                  <td className={`right num amount c-value ${r.type === 'income' ? 'in' : ''}`}>{r.type === 'income' ? '+' : '−'} {money(r.amount)}</td>
                  <td className="right actions c-actions">
                    <button className="btn subtle sm icon" onClick={() => setEditing(r)} aria-label="Editar" title="Editar"><Pencil size={15} /></button>
                    {r.nextDate && (
                      <button className="btn subtle sm icon" onClick={() => toggle(r)} aria-label={r.active ? 'Pausar' : 'Retomar'} title={r.active ? 'Pausar' : 'Retomar'}>
                        {r.active ? <Pause size={15} /> : <Play size={15} />}
                      </button>
                    )}
                    <button className="btn subtle sm icon danger" onClick={() => remove(r)} aria-label="Excluir" title="Excluir"><Trash2 size={15} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {creating && (
        <TransactionModal categories={categories} initial={null} defaultRepeat onClose={() => setCreating(false)} onSaved={() => { setCreating(false); toast('Recorrência criada'); load(); }} />
      )}
      {editing && (
        <EditRecurrenceModal recurrence={editing} categories={categories} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast('Recorrência atualizada'); load(); }} />
      )}
    </>
  );
}

function EditRecurrenceModal({ recurrence: r, categories, onClose, onSaved }: {
  recurrence: Recurrence; categories: Category[]; onClose: () => void; onSaved: () => void;
}) {
  useEscape(onClose);
  const [description, setDescription] = useState(r.description);
  const [amount, setAmount] = useState(r.amount.toFixed(2).replace('.', ','));
  const [categoryId, setCategoryId] = useState<number | ''>(r.categoryId ?? '');
  const [endDate, setEndDate] = useState(r.endDate ?? '');
  const [accountId, setAccountId] = useState(r.accountId);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { api.accounts().then(setAccounts); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = parseMoney(amount);
    if (!(value > 0)) return setError('Informe um valor maior que zero');
    try {
      await api.updateRecurrence(r.id, { amount: value, description, categoryId: categoryId === '' ? null : categoryId, endDate: endDate || null, active: r.active, accountId });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="card modal" onSubmit={submit}>
        <div className="modal-head">
          <h3>Editar recorrência</h3>
          <button type="button" className="btn subtle sm icon" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </div>
        <div className="hint">
          <Repeat size={15} />
          <span>{FREQUENCY_LABEL[r.frequency]} desde {dateBR(r.startDate)}. As mudanças valem para as próximas ocorrências.</span>
        </div>
        <label>Descrição<input value={description} onChange={(e) => setDescription(e.target.value)} required autoFocus /></label>
        <div className="row">
          <label>Valor (R$)<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
          <label>Até (opcional)<input type="date" value={endDate} min={r.startDate} onChange={(e) => setEndDate(e.target.value)} /></label>
        </div>
        <label>Categoria
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : '')}>
            <option value="">Sem categoria</option>
            {categories.filter((c) => c.type === r.type).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>Conta
          <select value={accountId} onChange={(e) => setAccountId(Number(e.target.value))}>
            {accounts.length === 0 && <option value={r.accountId}>{r.accountName}</option>}
            {accounts.filter((a) => !a.archived || a.id === accountId).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        {error && <div className="error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Salvar</button>
        </div>
      </form>
    </div>
  );
}
