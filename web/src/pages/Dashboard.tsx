import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  AlertTriangle, ArrowDownLeft, ArrowRight, ArrowUpRight, BarChart3, ChevronRight, CircleAlert, PieChart as PieIcon,
  Receipt, Target, TrendingDown, TrendingUp, Wallet,
} from 'lucide-react';
import { api, type Budget, type Dashboard, type Transaction } from '../api';
import { dateBR, money, monthLabel } from '../format';
import { CardHead, Delta, EmptyState, Skeleton, StatCard } from '../components/ui';

type Nav = (tab: 'transactions' | 'categories') => void;
const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });

export default function DashboardPage({ month, onNavigate }: { month: string; onNavigate: Nav }) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [recent, setRecent] = useState<Transaction[] | null>(null);
  const [budgets, setBudgets] = useState<Budget[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setError(''); setData(null); setRecent(null); setBudgets(null);
    // Ao trocar de mês rápido, a resposta do mês anterior não pode sobrescrever a atual.
    let current = true;
    const fail = (e: Error) => { if (current) setError(e.message); };
    api.dashboard(month).then((d) => { if (current) setData(d); }).catch(fail);
    api.transactions({ month }).then((t) => { if (current) setRecent(t.slice(0, 6)); }).catch(fail);
    api.budgets(month).then((b) => { if (current) setBudgets([...b].sort((a, z) => z.percent - a.percent).slice(0, 5)); }).catch(fail);
    return () => { current = false; };
  }, [month]);

  if (error) return <div className="error"><CircleAlert size={16} />{error}</div>;
  if (!data) return <DashboardSkeleton />;

  const prev = data.monthly[data.monthly.length - 2];
  const prevBalance = prev ? prev.income - prev.expense : 0;
  const savingsRate = data.income > 0 ? Math.round((data.balance / data.income) * 100) : null;
  const pct = data.budget.percent;
  const monthly = data.monthly.map((m) => ({ ...m, label: monthLabel(m.month) }));

  return (
    <>
      <section className="dash-top">
        <div className="card stat hero">
          <div className="stat-top">
            <span className="stat-label">Saldo do mês</span>
            <span className="stat-icon"><Wallet size={18} /></span>
          </div>
          <div>
            <div className="stat-value num">{money(data.balance)}</div>
            <div className="stat-foot" style={{ color: 'rgba(255,255,255,.8)', marginTop: 8 }}>
              <Delta current={data.balance} previous={prevBalance} /> vs. mês anterior
            </div>
          </div>
          <div className="hero-meta">
            <div>Patrimônio<strong className="num">{money(data.accumulatedBalance)}</strong></div>
            {savingsRate !== null && <div>Taxa de economia<strong>{savingsRate}%</strong></div>}
          </div>
        </div>

        <StatCard
          label="Entradas" value={money(data.income)} icon={TrendingUp} tone="pos"
          foot={<><Delta current={data.income} previous={prev?.income ?? 0} /> vs. mês anterior</>}
        />
        <StatCard
          label="Saídas" value={money(data.expense)} icon={TrendingDown} tone="neg"
          foot={<><Delta current={data.expense} previous={prev?.expense ?? 0} goodWhenUp={false} /> vs. mês anterior</>}
        />
        <StatCard
          label="Orçamento usado" value={pct === null ? '—' : `${pct}%`} icon={Target}
          tone={pct === null ? undefined : pct >= 100 ? 'neg' : pct >= 80 ? 'warn' : 'pos'}
          foot={pct === null
            ? <button className="btn link" style={{ padding: 0 }} onClick={() => onNavigate('categories')}>Definir orçamentos</button>
            : <>
                <span className="num">{money(data.budget.spent)} de {money(data.budget.limit)}</span>
              </>}
        />
      </section>

      {data.alerts.length > 0 && (
        <section className="alerts">
          {data.alerts.map((a) => (
            <div key={a.id} className={a.percent >= 100 ? 'alert danger' : 'alert'}>
              <AlertTriangle size={17} />
              <span>
                <strong>{a.categoryName}</strong> {a.percent >= 100 ? 'estourou o orçamento' : 'está perto do limite'}:{' '}
                <span className="num">{money(a.spent)} de {money(a.limit)}</span> ({a.percent}%)
              </span>
            </div>
          ))}
        </section>
      )}

      <section className="charts">
        <div className="card">
          <CardHead title="Entradas e saídas" sub="Últimos 6 meses" icon={BarChart3}>
            <div className="chart-legend">
              <span><i className="dot" style={{ background: 'var(--series-income)' }} />Entradas</span>
              <span><i className="dot" style={{ background: 'var(--series-expense)' }} />Saídas</span>
            </div>
          </CardHead>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={monthly} barGap={2} barCategoryGap="28%" margin={{ top: 4, right: 4, bottom: 0, left: -8 }}>
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: 'var(--border-strong)' }} tick={{ fill: 'var(--axis)', fontSize: 12 }} />
              <YAxis tickFormatter={(v) => compact.format(v)} tickLine={false} axisLine={false} width={52} tick={{ fill: 'var(--axis)', fontSize: 12 }} />
              <Tooltip content={<BarTooltip />} cursor={{ fill: 'var(--hover)', radius: 6 }} />
              <Bar dataKey="income" name="Entradas" fill="var(--series-income)" radius={[4, 4, 0, 0]} maxBarSize={26} />
              <Bar dataKey="expense" name="Saídas" fill="var(--series-expense)" radius={[4, 4, 0, 0]} maxBarSize={26} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="card">
          <CardHead title="Gastos por categoria" sub={monthLabel(month, 'long')} icon={PieIcon} />
          {data.byCategory.length === 0 ? (
            <EmptyState icon={PieIcon} title="Sem saídas neste mês" text="Os gastos aparecem aqui por categoria." />
          ) : (
            <div className="donut">
              <div className="donut-wrap">
                <ResponsiveContainer width="100%" height={200}>
                  <PieChart>
                    <Pie data={data.byCategory} dataKey="total" nameKey="name" innerRadius={64} outerRadius={92} paddingAngle={1.5} stroke="var(--surface)" strokeWidth={2} cornerRadius={4}>
                      {data.byCategory.map((c) => <Cell key={c.name} fill={c.color} />)}
                    </Pie>
                    <Tooltip content={<PieTooltip total={data.expense} />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="donut-center">
                  <span className="muted small">Total</span>
                  <strong className="num">{money(data.expense)}</strong>
                </div>
              </div>
              <ul className="legend">
                {data.byCategory.slice(0, 6).map((c) => {
                  const share = Math.round((c.total / data.expense) * 100);
                  return (
                    <li key={c.name}>
                      <span className="dot" style={{ background: c.color }} />
                      <span style={{ width: 96, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                      <span className="track"><i style={{ width: `${share}%`, background: c.color }} /></span>
                      <span className="num">{money(c.total)}</span>
                      <span className="muted num pct">{share}%</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </section>

      <section className="dash-bottom">
        <div className="card">
          <CardHead title="Últimas transações" icon={Receipt}>
            <button className="btn subtle sm" onClick={() => onNavigate('transactions')}>Ver todas <ArrowRight size={14} /></button>
          </CardHead>
          {!recent ? <Skeleton h={180} /> : recent.length === 0 ? (
            <EmptyState icon={Receipt} title="Nenhuma transação neste mês" />
          ) : (
            <ul className="tx-list">
              {recent.map((t) => (
                <li key={t.id}>
                  <span className="tx-icon" style={{ background: `color-mix(in srgb, ${t.categoryColor ?? '#94a3b8'} 14%, transparent)`, color: t.categoryColor ?? 'var(--muted)' }}>
                    {t.type === 'income' ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}
                  </span>
                  <span className="tx-main">
                    <strong>{t.description}</strong>
                    <span className="muted small">{t.categoryName ?? 'Sem categoria'} · {dateBR(t.date)}</span>
                  </span>
                  <span className={`num amount ${t.type === 'income' ? 'in' : ''}`}>{t.type === 'income' ? '+' : '−'} {money(t.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <CardHead title="Orçamentos" sub="Categorias mais comprometidas" icon={Target}>
            <button className="btn subtle sm" onClick={() => onNavigate('categories')}>Gerenciar <ChevronRight size={14} /></button>
          </CardHead>
          {!budgets ? <Skeleton h={180} /> : budgets.length === 0 ? (
            <EmptyState icon={Target} title="Nenhum orçamento definido" text="Defina limites por categoria para receber alertas." />
          ) : (
            <ul className="budgets">
              {budgets.map((b) => {
                const tone = b.percent >= 100 ? 'neg' : b.percent >= 80 ? 'warn' : 'pos';
                return (
                  <li key={b.id}>
                    <div className="budget-head">
                      <span className="chip"><span className="dot" style={{ background: b.categoryColor }} />{b.categoryName}</span>
                      <span className="num small muted">{b.percent}%</span>
                    </div>
                    <div className="bar"><div className={`fill ${tone}`} style={{ width: `${Math.min(b.percent, 100)}%` }} /></div>
                    <div className="budget-foot small muted num">
                      <span>{money(b.spent)}</span><span>de {money(b.limit)}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </>
  );
}

function BarTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const income = payload.find((p: any) => p.dataKey === 'income')?.value ?? 0;
  const expense = payload.find((p: any) => p.dataKey === 'expense')?.value ?? 0;
  const bal = income - expense;
  return (
    <div className="chart-tooltip">
      <div className="t">{label}</div>
      <div className="r"><span><i className="dot" style={{ background: 'var(--series-income)' }} />Entradas</span><b className="num">{money(income)}</b></div>
      <div className="r"><span><i className="dot" style={{ background: 'var(--series-expense)' }} />Saídas</span><b className="num">{money(expense)}</b></div>
      <div className="r" style={{ borderTop: '1px solid var(--border)', marginTop: 6, paddingTop: 6 }}>
        <span>Saldo</span><b className="num">{money(bal)}</b>
      </div>
    </div>
  );
}

function PieTooltip({ active, payload, total }: any) {
  if (!active || !payload?.length) return null;
  const p = payload[0];
  return (
    <div className="chart-tooltip">
      <div className="r"><span><i className="dot" style={{ background: p.payload.color }} />{p.name}</span><b className="num">{money(p.value)}</b></div>
      <div className="r"><span>do total</span><b>{Math.round((p.value / total) * 100)}%</b></div>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="skeleton-grid">
      <div className="dash-top">
        {[0, 1, 2, 3].map((i) => <div key={i} className="card"><Skeleton h={i === 0 ? 120 : 92} /></div>)}
      </div>
      <div className="charts">
        <div className="card"><Skeleton h={300} /></div>
        <div className="card"><Skeleton h={300} /></div>
      </div>
    </div>
  );
}
