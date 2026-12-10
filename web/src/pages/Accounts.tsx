import { useEffect, useState, type FormEvent } from 'react';
import { api, type Account, type AccountInput, type AccountKind, type Invoice, type Transfer, type TransferInput } from '../api';
import { ACCOUNT_KIND_LABEL, INVOICE_STATUS_LABEL, dateBR, money, monthLabel, parseMoney, today } from '../format';
import {
  AlertCircle, AlertTriangle, ArrowLeftRight, ArrowRight, Check, ChevronDown, ChevronUp, CreditCard, Landmark, Pencil,
  PiggyBank, Plus, Receipt, Trash2, TrendingUp, Wallet, X,
} from 'lucide-react';
import { CardHead, EmptyState, MonthPicker, Skeleton, StatCard, useFeedback, useEscape } from '../components/ui';

const round2 = (v: number) => Math.round(v * 100) / 100;

export default function AccountsPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const [transfer, setTransfer] = useState<Partial<TransferInput> | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const { confirm, toast } = useFeedback();

  const load = () => {
    api.accounts().then(setAccounts).catch((e) => toast(e.message, 'error'));
    api.transfers(10).then(setTransfers);
    setReloadKey((k) => k + 1);
  };
  useEffect(load, []);

  const active = accounts.filter((a) => !a.archived);
  const visible = showArchived ? accounts : active;
  const netWorth = round2(accounts.reduce((s, a) => s + a.balance, 0));
  const cash = round2(active.filter((a) => a.kind !== 'credit_card').reduce((s, a) => s + a.balance, 0));
  const openInvoices = round2(active.reduce((s, a) => s + (a.currentInvoice?.remaining ?? 0) + (a.lastInvoice?.remaining ?? 0), 0));
  const selectedCard = accounts.find((a) => a.id === selected && a.kind === 'credit_card');

  const removeTransfer = async (t: Transfer) => {
    const ok = await confirm({ title: 'Excluir transferência?', message: <>{money(t.amount)} de {t.fromName} para {t.toName}. Os saldos das duas contas serão recalculados.</>, confirmLabel: 'Excluir' });
    if (!ok) return;
    await api.deleteTransfer(t.id);
    toast('Transferência excluída');
    load();
  };

  return (
    <>
      <section className="kpis">
        <StatCard label="Patrimônio líquido" value={money(netWorth)} icon={Landmark} tone="brand" foot="Contas menos a dívida dos cartões" />
        <StatCard label="Disponível em contas" value={money(cash)} icon={Wallet} tone="pos" />
        <StatCard label="Faturas a pagar" value={money(openInvoices)} icon={CreditCard} tone={openInvoices > 0 ? 'neg' : undefined} foot="Fatura atual e anterior em aberto" />
      </section>

      <div className="toolbar">
        {accounts.some((a) => a.archived) && (
          <label className="check muted"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Mostrar arquivadas</label>
        )}
        <div className="grow" />
        <button className="btn ghost" onClick={() => setTransfer({})} disabled={active.length < 2}><ArrowLeftRight size={16} />Transferir</button>
        <button className="btn primary" onClick={() => setEditing('new')}><Plus size={16} />Nova conta</button>
      </div>

      <section className="accounts-grid">
        {visible.map((a) => (
          <AccountTile
            key={a.id}
            account={a}
            selected={a.id === selected}
            onSelect={() => setSelected(a.kind === 'credit_card' && a.id !== selected ? a.id : null)}
            onEdit={() => setEditing(a)}
          />
        ))}
      </section>

      {selectedCard && (
        <InvoicePanel
          key={`${selectedCard.id}-${reloadKey}`}
          card={selectedCard}
          onPay={(inv) => setTransfer({ toAccountId: selectedCard.id, amount: inv.remaining, invoiceMonth: inv.month, description: `Fatura ${selectedCard.name} ${monthLabel(inv.month)}` })}
        />
      )}

      <section className="card">
        <CardHead title="Transferências recentes" icon={ArrowLeftRight} sub="Movimentações entre suas contas e pagamentos de fatura" />
        {transfers.length === 0 ? (
          <EmptyState icon={ArrowLeftRight} title="Nenhuma transferência ainda" />
        ) : (
          <ul className="transfer-list">
            {transfers.map((t) => (
              <li key={t.id}>
                <span className="tx-icon" style={{ background: 'var(--brand-soft)', color: 'var(--brand-ink)' }}>
                  {t.invoiceMonth ? <Receipt size={16} /> : <ArrowLeftRight size={16} />}
                </span>
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="chip" style={{ fontWeight: 550 }}>
                    <span className="dot" style={{ background: t.fromColor }} />{t.fromName}
                    <ArrowRight size={13} className="muted" />
                    <span className="dot" style={{ background: t.toColor }} />{t.toName}
                  </span>
                  <div className="muted small">{dateBR(t.date)}{t.description && ` · ${t.description}`}</div>
                </span>
                <span className="num amount">{money(t.amount)}</span>
                <button className="btn subtle sm icon danger" onClick={() => removeTransfer(t)} aria-label="Excluir transferência" title="Excluir"><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing && (
        <AccountModal initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(msg) => { setEditing(null); toast(msg); load(); }} />
      )}
      {transfer && (
        <TransferModal accounts={active} initial={transfer} onClose={() => setTransfer(null)} onSaved={() => { toast(transfer.invoiceMonth ? 'Pagamento de fatura registrado' : 'Transferência realizada'); setTransfer(null); load(); }} />
      )}
    </>
  );
}

function AccountTile({ account: a, selected, onSelect, onEdit }: { account: Account; selected: boolean; onSelect: () => void; onEdit: () => void }) {
  const isCard = a.kind === 'credit_card';
  const usedPct = isCard && a.creditLimit ? Math.min(100, Math.round(((a.used ?? 0) / a.creditLimit) * 100)) : 0;
  const inv = a.currentInvoice;
  const pending = a.lastInvoice && a.lastInvoice.remaining > 0 ? a.lastInvoice : null;

  return (
    <div
      className={`card account-tile ${selected ? 'selected' : ''} ${a.archived ? 'archived' : ''} ${isCard ? 'clickable' : ''}`}
      style={{ '--accent': a.color } as React.CSSProperties}
      onClick={onSelect}
      role={isCard ? 'button' : undefined}
      tabIndex={isCard ? 0 : undefined}
      onKeyDown={isCard ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(); } } : undefined}
    >
      <div className="tile-head">
        <div className="tile-id">
          <span className="tile-icon" style={{ background: a.color }}><KindIcon kind={a.kind} /></span>
          <div style={{ minWidth: 0 }}>
            <strong>{a.name}</strong>
            <div className="muted small">{ACCOUNT_KIND_LABEL[a.kind]}{a.archived && ' · arquivada'}</div>
          </div>
        </div>
        <button className="btn subtle sm icon" onClick={(e) => { e.stopPropagation(); onEdit(); }} aria-label={`Editar ${a.name}`} title="Editar"><Pencil size={15} /></button>
      </div>

      {!isCard ? (
        <>
          <span className="muted small">Saldo atual</span>
          <div className={`tile-value num ${a.balance < 0 ? 'neg' : ''}`} style={{ marginTop: -8 }}>{money(a.balance)}</div>
        </>
      ) : (
        <>
          <div className="stat-foot">
            <span>Fatura atual</span>
            {inv && <span className={`status ${inv.status}`}>{INVOICE_STATUS_LABEL[inv.status]}</span>}
            {inv && <span>vence {dateBR(inv.due)}</span>}
          </div>
          <div className="tile-value num" style={{ marginTop: -4 }}>{money(inv?.total ?? 0)}</div>
          {pending && (
            <div className={`small ${pending.status === 'overdue' ? 'neg' : 'warn'}`} style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 550 }}>
              <AlertTriangle size={14} />
              Fatura de {monthLabel(pending.month)} {pending.status === 'overdue' ? 'vencida' : 'fechada'}: {money(pending.remaining)}
            </div>
          )}
          {a.creditLimit != null && (
            <div>
              <div className="bar"><div className={`fill ${usedPct >= 90 ? 'neg' : usedPct >= 70 ? 'warn' : 'pos'}`} style={{ width: `${usedPct}%` }} /></div>
              <div className="budget-foot small muted num"><span>{money(a.used ?? 0)} usado</span><span>{money(a.available ?? 0)} disponível</span></div>
            </div>
          )}
          <div className="tile-hint">{selected ? <>Ocultar fatura <ChevronUp size={14} /></> : <>Ver fatura <ChevronDown size={14} /></>}</div>
        </>
      )}
    </div>
  );
}

function InvoicePanel({ card, onPay }: { card: Account; onPay: (inv: Invoice) => void }) {
  const [month, setMonth] = useState(card.currentInvoice!.month);
  const [inv, setInv] = useState<Invoice | null>(null);

  useEffect(() => { api.invoice(card.id, month).then(setInv); }, [card.id, month]);

  return (
    <section className="card">
      <div className="invoice-head">
        <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Receipt size={17} className="muted" />Fatura · {card.name}</h3>
        <MonthPicker month={month} onChange={setMonth} />
      </div>

      {!inv ? <Skeleton h={160} /> : (
        <>
          <div className="invoice-summary">
            <div><div className="muted small">Período</div>{dateBR(inv.start)} a {dateBR(inv.end)}</div>
            <div><div className="muted small">Vencimento</div>{dateBR(inv.due)}</div>
            <div><div className="muted small">Status</div><span className={`status ${inv.status}`}>{INVOICE_STATUS_LABEL[inv.status]}</span></div>
            <div><div className="muted small">Total</div><strong className="num">{money(inv.total)}</strong></div>
            <div><div className="muted small">Pago</div><span className="num pos">{money(inv.paid)}</span></div>
            <div className="grow" />
            {inv.remaining > 0 && <button className="btn primary" onClick={() => onPay(inv)}><Check size={16} />Pagar {money(inv.remaining)}</button>}
          </div>

          {inv.items.length === 0 ? <EmptyState icon={Receipt} title="Nenhuma compra nesta fatura" /> : (
            <table>
              <tbody>
                {inv.items.map((t) => (
                  <tr key={t.id}>
                    <td className="num muted">{dateBR(t.date)}</td>
                    <td style={{ fontWeight: 500 }}>{t.description}</td>
                    <td>{t.categoryName && <span className="pill"><span className="dot" style={{ background: t.categoryColor ?? undefined }} />{t.categoryName}</span>}</td>
                    <td className={`right num amount ${t.type === 'income' ? 'in' : ''}`}>{t.type === 'income' ? '− ' : ''}{money(t.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}

const COLORS = ['#4f46e5', '#0ea5e9', '#16a34a', '#f59e0b', '#dc2626', '#9333ea', '#db2777', '#64748b'];

function KindIcon({ kind }: { kind: AccountKind }) {
  const Icon = { checking: Landmark, savings: PiggyBank, wallet: Wallet, investment: TrendingUp, credit_card: CreditCard }[kind];
  return <Icon size={19} />;
}

function AccountModal({ initial, onClose, onSaved }: { initial: Account | null; onClose: () => void; onSaved: (msg: string) => void }) {
  useEscape(onClose);
  const { confirm } = useFeedback();
  const [form, setForm] = useState({
    name: initial?.name ?? '',
    kind: (initial?.kind ?? 'checking') as AccountKind,
    color: initial?.color ?? COLORS[0],
    initialBalance: initial ? String(initial.initialBalance).replace('.', ',') : '0',
    creditLimit: initial?.creditLimit != null ? String(initial.creditLimit).replace('.', ',') : '',
    closingDay: String(initial?.closingDay ?? 3),
    dueDay: String(initial?.dueDay ?? 10),
    archived: initial?.archived ?? false,
  });
  const [error, setError] = useState('');
  const isCard = form.kind === 'credit_card';
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm({ ...form, [k]: v });

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError('');
    const body: AccountInput = {
      name: form.name, kind: form.kind, color: form.color, archived: form.archived,
      initialBalance: isCard ? 0 : parseMoney(form.initialBalance || '0'),
      creditLimit: isCard && form.creditLimit ? parseMoney(form.creditLimit) : null,
      closingDay: isCard ? Number(form.closingDay) : null,
      dueDay: isCard ? Number(form.dueDay) : null,
    };
    if (Number.isNaN(body.initialBalance)) return setError('Saldo inicial inválido');
    try { await api.saveAccount(body, initial?.id); onSaved(initial ? 'Conta atualizada' : 'Conta criada'); } catch (err) { setError((err as Error).message); }
  };

  const remove = async () => {
    if (!initial) return;
    const ok = await confirm({ title: `Excluir “${initial.name}”?`, message: 'Só é possível excluir contas sem lançamentos. Se houver histórico, arquive a conta.', confirmLabel: 'Excluir conta' });
    if (!ok) return;
    try { await api.deleteAccount(initial.id); onSaved('Conta excluída'); } catch (err) { setError((err as Error).message); }
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="card modal" onSubmit={submit}>
        <div className="modal-head">
          <h3>{initial ? 'Editar conta' : 'Nova conta'}</h3>
          <button type="button" className="btn subtle sm icon" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </div>
        <label>Nome<input value={form.name} onChange={(e) => set('name', e.target.value)} required autoFocus /></label>
        <label>Tipo
          <select value={form.kind} onChange={(e) => set('kind', e.target.value as AccountKind)}>
            {(Object.keys(ACCOUNT_KIND_LABEL) as AccountKind[])
              .filter((k) => !initial || (k === 'credit_card') === (initial.kind === 'credit_card'))
              .map((k) => <option key={k} value={k}>{ACCOUNT_KIND_LABEL[k]}</option>)}
          </select>
        </label>

        {isCard ? (
          <div className="row three">
            <label>Limite (R$)<input inputMode="decimal" placeholder="opcional" value={form.creditLimit} onChange={(e) => set('creditLimit', e.target.value)} /></label>
            <label>Fecha dia<input type="number" min={1} max={31} value={form.closingDay} onChange={(e) => set('closingDay', e.target.value)} required /></label>
            <label>Vence dia<input type="number" min={1} max={31} value={form.dueDay} onChange={(e) => set('dueDay', e.target.value)} required /></label>
          </div>
        ) : (
          <label>Saldo inicial (R$)<input inputMode="decimal" value={form.initialBalance} onChange={(e) => set('initialBalance', e.target.value)} /></label>
        )}

        <div>
          <div className="muted small" style={{ marginBottom: 4 }}>Cor</div>
          <div className="swatches">
            {COLORS.map((c) => (
              <button type="button" key={c} className={form.color === c ? 'on' : ''} style={{ background: c }} onClick={() => set('color', c)} aria-label={`Cor ${c}`} />
            ))}
          </div>
        </div>

        {initial && (
          <label className="check"><input type="checkbox" checked={form.archived} onChange={(e) => set('archived', e.target.checked)} />Arquivada (some das listas, mantém o histórico)</label>
        )}

        {error && <div className="error"><AlertCircle size={16} />{error}</div>}
        <div className="modal-actions">
          {initial && <button type="button" className="btn subtle danger" onClick={remove} style={{ marginRight: 'auto' }}><Trash2 size={15} />Excluir</button>}
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary">Salvar</button>
        </div>
      </form>
    </div>
  );
}

function TransferModal({ accounts, initial, onClose, onSaved }: {
  accounts: Account[]; initial: Partial<TransferInput>; onClose: () => void; onSaved: () => void;
}) {
  useEscape(onClose);
  const sources = accounts.filter((a) => a.kind !== 'credit_card');
  const [fromAccountId, setFrom] = useState<number>(initial.fromAccountId ?? sources[0]?.id ?? accounts[0]?.id);
  const [toAccountId, setTo] = useState<number>(initial.toAccountId ?? accounts.find((a) => a.id !== fromAccountId)?.id ?? 0);
  const [amount, setAmount] = useState(initial.amount ? initial.amount.toFixed(2).replace('.', ',') : '');
  const [date, setDate] = useState(today());
  const [description, setDescription] = useState(initial.description ?? '');
  const [error, setError] = useState('');
  const isPayment = !!initial.invoiceMonth;

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError('');
    const value = parseMoney(amount);
    if (!(value > 0)) return setError('Informe um valor maior que zero');
    try {
      await api.createTransfer({ fromAccountId, toAccountId, amount: value, date, description, invoiceMonth: initial.invoiceMonth ?? null });
      onSaved();
    } catch (err) { setError((err as Error).message); }
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="card modal" onSubmit={submit}>
        <div className="modal-head">
          <h3>{isPayment ? `Pagar fatura de ${monthLabel(initial.invoiceMonth!, 'long')}` : 'Transferir entre contas'}</h3>
          <button type="button" className="btn subtle sm icon" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </div>
        <div className="row">
          <label>De
            <select value={fromAccountId} onChange={(e) => setFrom(Number(e.target.value))}>
              {(isPayment ? sources : accounts).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label>Para
            <select value={toAccountId} onChange={(e) => setTo(Number(e.target.value))} disabled={isPayment}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        </div>
        <div className="row">
          <label>Valor (R$)<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus={!isPayment} /></label>
          <label>Data<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
        </div>
        <label>Descrição<input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="opcional" /></label>
        <div className="hint"><ArrowLeftRight size={15} /><span>Transferências não contam como entrada nem saída: só movem saldo entre contas.</span></div>
        {error && <div className="error"><AlertCircle size={16} />{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary">{isPayment ? 'Registrar pagamento' : 'Transferir'}</button>
        </div>
      </form>
    </div>
  );
}
