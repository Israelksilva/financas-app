import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  AlertCircle, ArrowDownLeft, ArrowUpRight, Baby, CalendarClock, Car, CheckCircle2, Clock, Flag, Gift, GraduationCap, Heart,
  History, Home, Laptop, LineChart, Minus, Pencil, PiggyBank, Plane, Plus, Shield, Target, Trash2, TrendingUp, Trophy, Wallet, X,
  type LucideIcon,
} from 'lucide-react';
import { api, type Account, type Contribution, type Goal, type GoalIcon, type GoalStatus } from '../api';
import { dateBR, money, monthLabel, parseMoney, today } from '../format';
import { CardHead, EmptyState, Skeleton, StatCard, useFeedback, useEscape } from '../components/ui';

const ICONS: Record<GoalIcon, LucideIcon> = {
  piggy: PiggyBank, shield: Shield, plane: Plane, home: Home, car: Car,
  graduation: GraduationCap, gift: Gift, laptop: Laptop, heart: Heart, baby: Baby,
};
const ICON_LABEL: Record<GoalIcon, string> = {
  piggy: 'Cofrinho', shield: 'Reserva', plane: 'Viagem', home: 'Casa', car: 'Carro',
  graduation: 'Estudos', gift: 'Presente', laptop: 'Eletrônicos', heart: 'Saúde', baby: 'Família',
};
const STATUS: Record<GoalStatus, { label: string; cls: string; icon: LucideIcon }> = {
  completed: { label: 'Concluída', cls: 'paid', icon: Trophy },
  on_track: { label: 'No ritmo', cls: 'paid', icon: TrendingUp },
  behind: { label: 'Abaixo do ritmo', cls: 'closed', icon: Clock },
  overdue: { label: 'Prazo vencido', cls: 'overdue', icon: AlertCircle },
  no_deadline: { label: 'Sem prazo', cls: 'open', icon: Flag },
  not_started: { label: 'Não iniciada', cls: '', icon: Flag },
};
const COLORS = ['#5b4cf0', '#0ea5e9', '#16a34a', '#f59e0b', '#ef4444', '#db2777', '#9333ea', '#0d9488'];

const shortMonth = (date: string) => monthLabel(date.slice(0, 7));

export default function GoalsPage() {
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState<Goal | 'new' | null>(null);
  const [contributing, setContributing] = useState<{ goal: Goal; withdraw: boolean } | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [showArchived, setShowArchived] = useState(false);
  const { toast } = useFeedback();

  const load = () => api.goals().then(setGoals).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); api.accounts().then((a) => setAccounts(a.filter((x) => !x.archived))); }, []);

  const list = goals ?? [];
  const active = list.filter((g) => !g.archived);
  const visible = showArchived ? list : active;
  const totalSaved = active.reduce((s, g) => s + g.saved, 0);
  const totalTarget = active.reduce((s, g) => s + g.target, 0);
  const monthlyNeeded = active.reduce((s, g) => s + (g.status !== 'completed' ? g.monthlyNeeded ?? 0 : 0), 0);
  const done = active.filter((g) => g.status === 'completed').length;
  const current = list.find((g) => g.id === selected) ?? null;

  const afterContribution = (before: Goal, after: Goal) => {
    if (before.status !== 'completed' && after.status === 'completed') toast(`Parabéns! Você concluiu a meta “${after.name}”.`);
    else toast('Valor registrado');
    setGoals((gs) => gs?.map((g) => (g.id === after.id ? after : g)) ?? null);
    setHistoryKey((k) => k + 1);
  };

  return (
    <>
      <section className="kpis">
        <StatCard
          label="Total guardado" value={money(totalSaved)} icon={PiggyBank} tone="brand"
          foot={totalTarget > 0 ? <span className="num">{Math.round((totalSaved / totalTarget) * 100)}% de {money(totalTarget)}</span> : undefined}
        />
        <StatCard
          label="Para guardar por mês" value={money(monthlyNeeded)} icon={CalendarClock} tone="warn"
          foot="Soma do necessário para cumprir os prazos"
        />
        <StatCard label="Metas concluídas" value={`${done} de ${active.length}`} icon={Trophy} tone="pos" />
      </section>

      <div className="toolbar">
        {list.some((g) => g.archived) && (
          <label className="check muted"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Mostrar arquivadas</label>
        )}
        <div className="grow" />
        <button className="btn primary" onClick={() => setEditing('new')}><Plus size={16} />Nova meta</button>
      </div>

      {!goals ? (
        <div className="goals-grid">{[0, 1, 2].map((i) => <div key={i} className="card"><Skeleton h={170} /></div>)}</div>
      ) : visible.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Target} title="Nenhuma meta ainda"
            text="Reserva de emergência, viagem, carro novo… Defina um valor e um prazo e acompanhe quanto guardar por mês."
            action={<button className="btn primary" onClick={() => setEditing('new')}><Plus size={16} />Criar primeira meta</button>}
          />
        </div>
      ) : (
        <section className="goals-grid">
          {visible.map((g) => (
            <GoalCard
              key={g.id} goal={g} selected={g.id === selected}
              onSelect={() => setSelected(g.id === selected ? null : g.id)}
              onEdit={() => setEditing(g)}
              onContribute={(withdraw) => setContributing({ goal: g, withdraw })}
            />
          ))}
        </section>
      )}

      {current && (
        <GoalDetail
          key={`${current.id}-${historyKey}`}
          goal={current}
          onChanged={(g) => { setGoals((gs) => gs?.map((x) => (x.id === g.id ? g : x)) ?? null); setHistoryKey((k) => k + 1); }}
        />
      )}

      {editing && (
        <GoalModal
          initial={editing === 'new' ? null : editing}
          accounts={accounts}
          onClose={() => setEditing(null)}
          onSaved={(msg, deletedId) => { setEditing(null); if (deletedId === selected) setSelected(null); toast(msg); load(); }}
        />
      )}
      {contributing && (
        <ContributionModal
          goal={contributing.goal}
          withdraw={contributing.withdraw}
          accounts={accounts}
          onClose={() => setContributing(null)}
          onSaved={(g) => { afterContribution(contributing.goal, g); setContributing(null); }}
        />
      )}
    </>
  );
}

/* ───────────── card ───────────── */

function Ring({ percent, color, size = 84 }: { percent: number; color: string; size?: number }) {
  const stroke = 8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="ring" aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={stroke} />
      <circle
        cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(percent, 100) / 100)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dashoffset .6s ease' }}
      />
    </svg>
  );
}

function GoalTip({ g }: { g: Goal }) {
  if (g.status === 'completed') return <><Trophy size={14} /><span>Objetivo alcançado. Parabéns!</span></>;
  if (g.status === 'overdue') return <><AlertCircle size={14} /><span>O prazo passou. Faltam {money(g.remaining)}; ajuste o prazo ou continue guardando.</span></>;
  if (g.monthlyNeeded != null) {
    return <><CalendarClock size={14} /><span>Guarde <strong className="num">{money(g.monthlyNeeded)}/mês</strong> para chegar em {shortMonth(g.targetDate!)}</span></>;
  }
  if (g.projectedDate) return <><TrendingUp size={14} /><span>No ritmo atual, você chega lá em <strong>{shortMonth(g.projectedDate)}</strong></span></>;
  return <><Flag size={14} /><span>Faça o primeiro aporte para ver a previsão</span></>;
}

function GoalCard({ goal: g, selected, onSelect, onEdit, onContribute }: {
  goal: Goal; selected: boolean; onSelect: () => void; onEdit: () => void; onContribute: (withdraw: boolean) => void;
}) {
  const Icon = ICONS[g.icon] ?? PiggyBank;
  const st = STATUS[g.status];
  const StIcon = st.icon;
  return (
    <div
      className={`card goal-card ${selected ? 'selected' : ''} ${g.archived ? 'archived' : ''} ${g.status === 'completed' ? 'done' : ''}`}
      style={{ '--accent': g.color } as React.CSSProperties}
      onClick={onSelect} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onSelect(); } }}
      aria-expanded={selected}
    >
      <div className="goal-top">
        <div className="ring-wrap">
          <Ring percent={g.percent} color={g.color} />
          <span className="ring-icon" style={{ color: g.color }}><Icon size={24} /></span>
        </div>
        <div className="goal-id">
          <strong>{g.name}</strong>
          <span className={`status ${st.cls}`}><StIcon size={12} />{st.label}</span>
          <span className="muted small">
            {g.targetDate ? <>até {dateBR(g.targetDate)}{g.monthsLeft != null && ` · ${g.monthsLeft < 1 ? 'menos de 1 mês' : `${Math.round(g.monthsLeft)} ${Math.round(g.monthsLeft) === 1 ? 'mês' : 'meses'}`}`}</> : 'Sem prazo definido'}
          </span>
        </div>
        <button className="btn subtle sm icon" onClick={(e) => { e.stopPropagation(); onEdit(); }} aria-label={`Editar ${g.name}`} title="Editar"><Pencil size={15} /></button>
      </div>

      <div>
        <div className="goal-amounts">
          <span className="tile-value num">{money(g.saved)}</span>
          <span className="muted num">de {money(g.target)}</span>
          <span className="grow" />
          <strong className="num" style={{ color: g.color }}>{g.percent.toLocaleString('pt-BR')}%</strong>
        </div>
        <div className="bar" style={{ marginTop: 8 }}><div className="fill" style={{ width: `${Math.min(g.percent, 100)}%`, background: g.color }} /></div>
      </div>

      <div className="goal-tip"><GoalTip g={g} /></div>

      {g.accountName && <div className="muted small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Wallet size={13} />Guardado em {g.accountName}</div>}

      <div className="goal-actions" onClick={(e) => e.stopPropagation()}>
        <button className="btn primary sm" onClick={() => onContribute(false)} disabled={g.archived}><Plus size={14} />Guardar</button>
        <button className="btn ghost sm" onClick={() => onContribute(true)} disabled={g.saved <= 0 || g.archived}><Minus size={14} />Retirar</button>
        <span className="grow" />
        <span className="tile-hint">{selected ? 'Ocultar' : 'Histórico'}</span>
      </div>
    </div>
  );
}

/* ───────────── detalhe: gráfico + histórico ───────────── */

function GoalDetail({ goal: g, onChanged }: { goal: Goal; onChanged: (g: Goal) => void }) {
  const [items, setItems] = useState<Contribution[] | null>(null);
  const { confirm, toast } = useFeedback();

  useEffect(() => { api.contributions(g.id).then(setItems); }, [g.id]);

  const series = useMemo(() => {
    if (!items?.length) return [];
    let acc = 0;
    const points = [...items].reverse().map((c) => { acc += c.amount; return { date: c.date, saved: Math.round(acc * 100) / 100 }; });
    // um ponto por dia (o último do dia vale)
    const byDay = new Map(points.map((p) => [p.date, p]));
    const out = [...byDay.values()];
    if (out[out.length - 1].date < today()) out.push({ date: today(), saved: out[out.length - 1].saved });
    return out;
  }, [items]);

  const remove = async (c: Contribution) => {
    const ok = await confirm({
      title: c.amount > 0 ? 'Excluir aporte?' : 'Excluir retirada?',
      message: <>{money(Math.abs(c.amount))} em {dateBR(c.date)}.{c.transferId && ' A transferência entre contas feita junto também será desfeita.'}</>,
      confirmLabel: 'Excluir',
    });
    if (!ok) return;
    const updated = await api.deleteContribution(g.id, c.id);
    toast('Registro excluído');
    onChanged(updated);
  };

  return (
    <section className="goal-detail">
      <div className="card">
        <CardHead title={`Evolução · ${g.name}`} icon={LineChart} sub={`${g.contributions} registros · ritmo dos últimos 3 meses: ${money(g.pace)}/mês`} />
        {!items ? <Skeleton h={240} /> : series.length < 2 ? (
          <EmptyState icon={LineChart} title="Ainda sem histórico suficiente" text="O gráfico aparece a partir do segundo registro." />
        ) : (
          <ResponsiveContainer width="100%" height={250}>
            <AreaChart data={series} margin={{ top: 16, right: 8, bottom: 0, left: -8 }}>
              <defs>
                <linearGradient id={`grad-${g.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={g.color} stopOpacity={0.32} />
                  <stop offset="100%" stopColor={g.color} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis dataKey="date" tickFormatter={(d) => dateBR(d).slice(0, 5)} tickLine={false} axisLine={{ stroke: 'var(--border-strong)' }} tick={{ fill: 'var(--axis)', fontSize: 12 }} minTickGap={24} />
              <YAxis tickFormatter={(v) => new Intl.NumberFormat('pt-BR', { notation: 'compact' }).format(v)} tickLine={false} axisLine={false} width={52} tick={{ fill: 'var(--axis)', fontSize: 12 }} domain={[0, (max: number) => Math.max(max, g.target) * 1.05]} />
              <ReferenceLine y={g.target} stroke="var(--text-2)" strokeDasharray="5 4" label={{ value: `Objetivo ${money(g.target)}`, position: 'insideTopRight', fill: 'var(--text-2)', fontSize: 12 }} />
              <Tooltip content={<SavedTooltip target={g.target} />} cursor={{ stroke: 'var(--border-strong)' }} />
              <Area type="monotone" dataKey="saved" stroke={g.color} strokeWidth={2} fill={`url(#grad-${g.id})`} activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="card">
        <CardHead title="Histórico" icon={History} />
        {!items ? <Skeleton h={200} /> : items.length === 0 ? <EmptyState icon={PiggyBank} title="Nenhum aporte ainda" /> : (
          <ul className="tx-list">
            {items.map((c) => (
              <li key={c.id}>
                <span className="tx-icon" style={{ background: c.amount > 0 ? 'var(--pos-soft)' : 'var(--neg-soft)', color: c.amount > 0 ? 'var(--pos)' : 'var(--neg)' }}>
                  {c.amount > 0 ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
                </span>
                <span className="tx-main">
                  <strong>{c.amount > 0 ? 'Aporte' : 'Retirada'}{c.note && ` · ${c.note}`}</strong>
                  <span className="muted small">{dateBR(c.date)}{c.fromAccountName && ` · via ${c.fromAccountName}`}</span>
                </span>
                <span className={`num amount ${c.amount > 0 ? 'in' : ''}`}>{c.amount > 0 ? '+' : '−'} {money(Math.abs(c.amount))}</span>
                <button className="btn subtle sm icon danger" onClick={() => remove(c)} aria-label="Excluir registro" title="Excluir"><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function SavedTooltip({ active, payload, target }: any) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <div className="t">{dateBR(p.date)}</div>
      <div className="r"><span>Guardado</span><b className="num">{money(p.saved)}</b></div>
      <div className="r"><span>do objetivo</span><b>{Math.round((p.saved / target) * 100)}%</b></div>
    </div>
  );
}

/* ───────────── modais ───────────── */

function GoalModal({ initial, accounts, onClose, onSaved }: {
  initial: Goal | null; accounts: Account[]; onClose: () => void; onSaved: (msg: string, deletedId?: number) => void;
}) {
  useEscape(onClose);
  const { confirm } = useFeedback();
  const [name, setName] = useState(initial?.name ?? '');
  const [target, setTarget] = useState(initial ? initial.target.toFixed(2).replace('.', ',') : '');
  const [targetDate, setTargetDate] = useState(initial?.targetDate ?? '');
  const [icon, setIcon] = useState<GoalIcon>(initial?.icon ?? 'piggy');
  const [color, setColor] = useState(initial?.color ?? COLORS[0]);
  const [accountId, setAccountId] = useState<number | ''>(initial?.accountId ?? '');
  const [archived, setArchived] = useState(initial?.archived ?? false);
  const [error, setError] = useState('');

  const value = parseMoney(target);
  const months = targetDate ? (() => {
    const [y1, m1, d1] = today().split('-').map(Number);
    const [y2, m2, d2] = targetDate.split('-').map(Number);
    return (y2 - y1) * 12 + (m2 - m1) + (d2 - d1) / 30.4375;
  })() : null;
  const remaining = value > 0 ? value - (initial?.saved ?? 0) : 0;
  const preview = months && months > 0 && remaining > 0 ? remaining / months : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError('');
    if (!(value > 0)) return setError('Informe um valor de objetivo maior que zero');
    try {
      await api.saveGoal({ name, target: value, targetDate: targetDate || null, icon, color, accountId: accountId === '' ? null : accountId, archived }, initial?.id);
      onSaved(initial ? 'Meta atualizada' : 'Meta criada');
    } catch (err) { setError((err as Error).message); }
  };

  const remove = async () => {
    if (!initial) return;
    const ok = await confirm({
      title: `Excluir “${initial.name}”?`,
      message: 'A meta e o histórico de aportes serão removidos. O dinheiro já transferido continua nas contas.',
      confirmLabel: 'Excluir meta',
    });
    if (!ok) return;
    try { await api.deleteGoal(initial.id); onSaved('Meta excluída', initial.id); } catch (err) { setError((err as Error).message); }
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="card modal" onSubmit={submit}>
        <div className="modal-head">
          <h3>{initial ? 'Editar meta' : 'Nova meta'}</h3>
          <button type="button" className="btn subtle sm icon" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </div>
        <label>Nome<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Viagem para o Nordeste" required autoFocus maxLength={80} /></label>
        <div className="row">
          <label>Objetivo (R$)<input inputMode="decimal" placeholder="0,00" value={target} onChange={(e) => setTarget(e.target.value)} required /></label>
          <label>Prazo (opcional)<input type="date" value={targetDate} min={today()} onChange={(e) => setTargetDate(e.target.value)} /></label>
        </div>
        {preview && <div className="hint"><CalendarClock size={15} /><span>Para chegar lá, guarde cerca de <strong className="num">{money(Math.ceil(preview * 100) / 100)}</strong> por mês.</span></div>}

        <div>
          <div className="muted small" style={{ marginBottom: 6, fontWeight: 500 }}>Ícone</div>
          <div className="icon-picker">
            {(Object.keys(ICONS) as GoalIcon[]).map((k) => {
              const I = ICONS[k];
              return (
                <button type="button" key={k} className={icon === k ? 'on' : ''} onClick={() => setIcon(k)} title={ICON_LABEL[k]} aria-label={ICON_LABEL[k]}
                  style={icon === k ? { background: color, borderColor: color } : undefined}>
                  <I size={18} />
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <div className="muted small" style={{ marginBottom: 6, fontWeight: 500 }}>Cor</div>
          <div className="swatches">
            {COLORS.map((c) => <button type="button" key={c} className={color === c ? 'on' : ''} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Cor ${c}`} />)}
          </div>
        </div>

        <label>Onde o dinheiro fica guardado (opcional)
          <select value={accountId} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')}>
            <option value="">Não vincular a uma conta</option>
            {accounts.filter((a) => a.kind !== 'credit_card').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        {accountId !== '' && <div className="hint"><Wallet size={15} /><span>Ao guardar, você pode transferir o valor de outra conta para esta automaticamente.</span></div>}

        {initial && <label className="check"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />Arquivar (some da lista, mantém o histórico)</label>}

        {error && <div className="error"><AlertCircle size={16} />{error}</div>}
        <div className="modal-actions">
          {initial && <button type="button" className="btn subtle danger" onClick={remove} style={{ marginRight: 'auto' }}><Trash2 size={15} />Excluir</button>}
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary">{initial ? 'Salvar' : 'Criar meta'}</button>
        </div>
      </form>
    </div>
  );
}

function ContributionModal({ goal: g, withdraw: initialWithdraw, accounts, onClose, onSaved }: {
  goal: Goal; withdraw: boolean; accounts: Account[]; onClose: () => void; onSaved: (g: Goal) => void;
}) {
  useEscape(onClose);
  const [withdraw, setWithdraw] = useState(initialWithdraw);
  const suggested = !initialWithdraw && g.monthlyNeeded ? g.monthlyNeeded : null;
  const [amount, setAmount] = useState(suggested ? suggested.toFixed(2).replace('.', ',') : '');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const others = accounts.filter((a) => a.id !== g.accountId && a.kind !== 'credit_card');
  const [moveMoney, setMoveMoney] = useState(!!g.accountId && others.length > 0);
  const [fromAccountId, setFromAccountId] = useState<number | ''>(others[0]?.id ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError('');
    const value = parseMoney(amount);
    if (!(value > 0)) return setError('Informe um valor maior que zero');
    if (withdraw && value > g.saved) return setError(`Você só tem ${money(g.saved)} guardado nesta meta`);
    setBusy(true);
    try {
      const r = await api.contribute(g.id, {
        amount: withdraw ? -value : value, date, note,
        fromAccountId: g.accountId && moveMoney && fromAccountId !== '' ? fromAccountId : null,
      });
      onSaved(r.goal);
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="card modal" onSubmit={submit}>
        <div className="modal-head">
          <h3>{g.name}</h3>
          <button type="button" className="btn subtle sm icon" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </div>
        <div className="segmented">
          <button type="button" className={!withdraw ? 'on pos' : ''} onClick={() => setWithdraw(false)}><ArrowDownLeft size={16} />Guardar</button>
          <button type="button" className={withdraw ? 'on neg' : ''} onClick={() => setWithdraw(true)} disabled={g.saved <= 0}><ArrowUpRight size={16} />Retirar</button>
        </div>
        <div className="row">
          <label>Valor (R$)<input inputMode="decimal" placeholder="0,00" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus /></label>
          <label>Data<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
        </div>
        {suggested && !withdraw && <div className="hint"><CheckCircle2 size={15} /><span>Valor sugerido para manter o ritmo até {shortMonth(g.targetDate!)}.</span></div>}
        <label>Observação<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="opcional" maxLength={200} /></label>

        {g.accountId && others.length > 0 && (
          <>
            <label className="check">
              <input type="checkbox" checked={moveMoney} onChange={(e) => setMoveMoney(e.target.checked)} />
              {withdraw ? `Transferir de ${g.accountName} para outra conta` : `Transferir de outra conta para ${g.accountName}`}
            </label>
            {moveMoney && (
              <label>{withdraw ? 'Para a conta' : 'Da conta'}
                <select value={fromAccountId} onChange={(e) => setFromAccountId(Number(e.target.value))}>
                  {others.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
            )}
          </>
        )}

        {error && <div className="error"><AlertCircle size={16} />{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Salvando…' : withdraw ? 'Registrar retirada' : 'Guardar'}</button>
        </div>
      </form>
    </div>
  );
}
