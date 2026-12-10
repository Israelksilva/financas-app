import { useEffect, useState, type FormEvent } from 'react';
import { Check, Pencil, Plus, Tags, Target, Trash2, X } from 'lucide-react';
import { api, type Budget, type Category, type TxType } from '../api';
import { money, monthLabel, parseMoney } from '../format';
import { CardHead, EmptyState, useFeedback } from '../components/ui';

export default function CategoriesPage({ month }: { month: string }) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const { confirm, toast } = useFeedback();

  const [newCat, setNewCat] = useState<{ name: string; type: TxType; color: string }>({ name: '', type: 'expense', color: '#0ea5e9' });
  const [newBudget, setNewBudget] = useState<{ categoryId: number | ''; limit: string }>({ categoryId: '', limit: '' });

  const [editing, setEditing] = useState<Category | null>(null);

  const loadCats = () => api.categories().then(setCategories);
  const loadBudgets = () => api.budgets(month).then(setBudgets);

  useEffect(() => { loadCats(); }, []);
  useEffect(() => { loadBudgets(); }, [month]);

  const wrap = (fn: () => Promise<unknown>) => async (e?: FormEvent) => {
    e?.preventDefault();
    try { await fn(); } catch (err) { toast((err as Error).message, 'error'); }
  };

  const addCategory = wrap(async () => {
    await api.createCategory(newCat);
    toast(`Categoria “${newCat.name}” criada`);
    setNewCat({ ...newCat, name: '' });
    await loadCats();
  });

  const saveCategory = wrap(async () => {
    if (!editing) return;
    await api.updateCategory(editing);
    setEditing(null);
    toast('Categoria atualizada');
    await Promise.all([loadCats(), loadBudgets()]);
  });

  const removeCategory = (c: Category) => wrap(async () => {
    const ok = await confirm({ title: `Excluir “${c.name}”?`, message: 'As transações desta categoria ficarão sem categoria, e o orçamento dela será removido.', confirmLabel: 'Excluir categoria' });
    if (!ok) return;
    await api.deleteCategory(c.id);
    toast('Categoria excluída');
    await Promise.all([loadCats(), loadBudgets()]);
  })();

  const saveBudget = wrap(async () => {
    const limit = parseMoney(newBudget.limit);
    if (newBudget.categoryId === '' || !(limit > 0)) throw new Error('Escolha uma categoria e um limite maior que zero');
    setBudgets(await api.saveBudget({ categoryId: newBudget.categoryId, month, limit }));
    setNewBudget({ categoryId: '', limit: '' });
    toast('Orçamento salvo');
  });

  const removeBudget = (b: Budget) => wrap(async () => { await api.deleteBudget(b.id); toast('Orçamento removido'); await loadBudgets(); })();

  const expenseCats = categories.filter((c) => c.type === 'expense');
  const totalLimit = budgets.reduce((s, b) => s + b.limit, 0);
  const totalSpent = budgets.reduce((s, b) => s + b.spent, 0);

  return (
    <div className="two-col">
      <section className="card">
        <CardHead
          title="Orçamentos"
          icon={Target}
          sub={budgets.length ? <span className="num">{money(totalSpent)} de {money(totalLimit)} em {monthLabel(month, 'long')}</span> : monthLabel(month, 'long')}
        />
        <form className="inline-form" onSubmit={saveBudget}>
          <select value={newBudget.categoryId} onChange={(e) => setNewBudget({ ...newBudget, categoryId: e.target.value ? Number(e.target.value) : '' })} aria-label="Categoria">
            <option value="">Categoria…</option>
            {expenseCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input placeholder="Limite (R$)" inputMode="decimal" value={newBudget.limit} onChange={(e) => setNewBudget({ ...newBudget, limit: e.target.value })} aria-label="Limite" />
          <button className="btn primary"><Plus size={16} />Definir</button>
        </form>

        {budgets.length === 0 ? (
          <EmptyState icon={Target} title="Nenhum orçamento neste mês" text="Defina um limite para acompanhar e receber alertas." />
        ) : (
          <ul className="budgets">
            {budgets.map((b) => {
              const tone = b.percent >= 100 ? 'neg' : b.percent >= 80 ? 'warn' : 'pos';
              const left = b.limit - b.spent;
              return (
                <li key={b.id}>
                  <div className="budget-head">
                    <span className="chip"><span className="dot" style={{ background: b.categoryColor }} />{b.categoryName}</span>
                    <span className={`status ${tone === 'neg' ? 'overdue' : tone === 'warn' ? 'closed' : 'paid'}`}>{b.percent}%</span>
                    <button className="btn subtle sm icon" onClick={() => removeBudget(b)} aria-label="Remover orçamento" title="Remover"><X size={15} /></button>
                  </div>
                  <div className="bar"><div className={`fill ${tone}`} style={{ width: `${Math.min(b.percent, 100)}%` }} /></div>
                  <div className="budget-foot small num">
                    <span className="muted">{money(b.spent)} de {money(b.limit)}</span>
                    <span className={left < 0 ? 'neg' : 'muted'}>{left < 0 ? `${money(-left)} acima` : `${money(left)} restantes`}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card">
        <CardHead title="Categorias" icon={Tags} sub={`${categories.length} categorias`} />
        <form className="inline-form" onSubmit={addCategory}>
          <input placeholder="Nova categoria" value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })} required aria-label="Nome" />
          <select value={newCat.type} onChange={(e) => setNewCat({ ...newCat, type: e.target.value as TxType })} aria-label="Tipo">
            <option value="expense">Saída</option>
            <option value="income">Entrada</option>
          </select>
          <input type="color" value={newCat.color} onChange={(e) => setNewCat({ ...newCat, color: e.target.value })} aria-label="Cor" />
          <button className="btn primary"><Plus size={16} />Adicionar</button>
        </form>

        {(['income', 'expense'] as const).map((type) => (
          <div key={type} style={{ marginTop: 8 }}>
            <h4 style={{ margin: '12px 8px 6px' }}>{type === 'income' ? 'Entradas' : 'Saídas'}</h4>
            <ul className="cat-list">
              {categories.filter((c) => c.type === type).map((c) => (
                <li key={c.id}>
                  {editing?.id === c.id ? (
                    <form className="cat-edit" onSubmit={saveCategory} onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}>
                      <input type="color" value={editing.color} onChange={(e) => setEditing({ ...editing, color: e.target.value })} aria-label="Cor" />
                      <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} required maxLength={60} autoFocus aria-label="Nome" />
                      <button className="btn subtle sm icon" aria-label="Salvar" title="Salvar"><Check size={15} /></button>
                      <button type="button" className="btn subtle sm icon" onClick={() => setEditing(null)} aria-label="Cancelar" title="Cancelar"><X size={15} /></button>
                    </form>
                  ) : (
                    <>
                      <span className="pill"><span className="dot" style={{ background: c.color }} />{c.name}</span>
                      <span className="chip">
                        <button className="btn subtle sm icon" onClick={() => setEditing(c)} aria-label={`Editar ${c.name}`} title="Editar"><Pencil size={15} /></button>
                        <button className="btn subtle sm icon danger" onClick={() => removeCategory(c)} aria-label={`Excluir ${c.name}`} title="Excluir"><Trash2 size={15} /></button>
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}
