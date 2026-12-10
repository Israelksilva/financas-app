import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowDownLeft, ArrowUpRight, CreditCard, Repeat, X } from 'lucide-react';
import { api, type Account, type Category, type Frequency, type Transaction, type TxType } from '../api';
import { FREQUENCY_LABEL, invoiceMonthOf, monthLabel, parseMoney, today } from '../format';
import { useEscape } from './ui';

interface Props {
  categories: Category[];
  initial: Transaction | null;
  onClose: () => void;
  onSaved: () => void;
  defaultRepeat?: boolean;
}

export default function TransactionModal({ categories, initial, onClose, onSaved, defaultRepeat = false }: Props) {
  useEscape(onClose);
  const [type, setType] = useState<TxType>(initial?.type ?? 'expense');
  const [amount, setAmount] = useState(initial ? initial.amount.toFixed(2).replace('.', ',') : '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [date, setDate] = useState(initial?.date ?? today());
  const [categoryId, setCategoryId] = useState<number | ''>(initial?.categoryId ?? '');
  const [repeat, setRepeat] = useState(defaultRepeat);
  const [frequency, setFrequency] = useState<Frequency>('monthly');
  const [endDate, setEndDate] = useState('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState<number | ''>(initial?.accountId ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.accounts().then((list) => {
      setAccounts(list);
      setAccountId((cur) => cur || (list.find((a) => !a.archived)?.id ?? ''));
    });
  }, []);

  const options = categories.filter((c) => c.type === type);
  const account = accounts.find((a) => a.id === accountId);
  const visibleAccounts = accounts.filter((a) => !a.archived || a.id === accountId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = parseMoney(amount);
    if (!(value > 0)) return setError('Informe um valor maior que zero');
    if (accountId === '') return setError('Escolha uma conta');
    setBusy(true); setError('');
    try {
      const input = { type, amount: value, description, date, categoryId: categoryId === '' ? null : categoryId, accountId };
      if (repeat && !initial) await api.createRecurrence({ ...input, frequency, endDate: endDate || null });
      else await api.saveTransaction(input, initial?.id);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="card modal" onSubmit={submit}>
        <div className="modal-head">
          <h3>{initial ? 'Editar transação' : repeat ? 'Nova transação recorrente' : 'Nova transação'}</h3>
          <button type="button" className="btn subtle sm icon" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </div>

        <div className="segmented">
          <button type="button" className={type === 'income' ? 'on pos' : ''} onClick={() => { setType('income'); setCategoryId(''); }}><ArrowDownLeft size={16} />Entrada</button>
          <button type="button" className={type === 'expense' ? 'on neg' : ''} onClick={() => { setType('expense'); setCategoryId(''); }}><ArrowUpRight size={16} />Saída</button>
        </div>

        <label>Descrição<input value={description} onChange={(e) => setDescription(e.target.value)} required autoFocus /></label>
        <div className="row">
          <label>Valor (R$)<input inputMode="decimal" placeholder="0,00" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
          <label>{repeat ? 'Primeira data' : 'Data'}<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
        </div>
        <div className="row">
          <label>Categoria
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : '')}>
              <option value="">Sem categoria</option>
              {options.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label>{type === 'income' ? 'Recebido em' : 'Pago com'}
            <select value={accountId} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')} required>
              {accounts.length === 0 && <option value="">Carregando…</option>}
              {visibleAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        </div>
        {account?.kind === 'credit_card' && account.closingDay && date && (
          <div className="hint">
            <CreditCard size={15} />
            <span>{type === 'expense' ? 'Entra' : 'Estorno entra'} na fatura de <strong>{monthLabel(invoiceMonthOf(date, account.closingDay), 'long')}</strong> (fecha dia {account.closingDay}).</span>
          </div>
        )}

        {initial?.recurrenceId && (
          <div className="hint"><Repeat size={15} /><span>Gerada por uma recorrência. Esta edição muda só esta ocorrência; para as próximas, use Recorrentes.</span></div>
        )}

        {!initial && (
          <>
            <label className="check">
              <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
              Repetir esta transação
            </label>
            {repeat && (
              <div className="row">
                <label>Frequência
                  <select value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency)}>
                    {(Object.keys(FREQUENCY_LABEL) as Frequency[]).map((f) => <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>)}
                  </select>
                </label>
                <label>Até (opcional)<input type="date" value={endDate} min={date} onChange={(e) => setEndDate(e.target.value)} /></label>
              </div>
            )}
          </>
        )}

        {error && <div className="error"><AlertCircle size={16} />{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </div>
  );
}
