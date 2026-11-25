import { useEffect, useState, type DragEvent } from 'react';
import { api, type Account, type Category, type CsvMapping, type ImportPreview, type ImportRecord, type ImportRow, type ImportRowStatus } from '../api';
import { dateBR, money } from '../format';
import { AlertCircle, AlertTriangle, CheckCircle2, Columns3, Download, FileText, History, Undo2, UploadCloud } from 'lucide-react';
import { CardHead, EmptyState, useFeedback } from '../components/ui';

const STATUS: Record<ImportRowStatus, { label: string; cls: string; hint: string }> = {
  new: { label: 'Nova', cls: 'paid', hint: '' },
  duplicate: { label: 'Já importada', cls: '', hint: 'Esta linha já foi importada antes (mesmo identificador).' },
  possible_duplicate: { label: 'Possível duplicata', cls: 'closed', hint: '' },
  payment: { label: 'Pagamento de fatura', cls: '', hint: 'Pagamentos de fatura são registrados como transferência na aba Contas.' },
};

/** Extratos brasileiros costumam vir em Windows-1252; tenta UTF-8 primeiro. */
async function readText(file: File) {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('windows-1252').decode(buf); }
}

export default function ImportPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [history, setHistory] = useState<ImportRecord[]>([]);
  const [accountId, setAccountId] = useState<number | ''>('');
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ importId: number | null; inserted: number; skipped: number } | null>(null);
  const { confirm, toast } = useFeedback();

  const loadHistory = () => api.imports().then(setHistory);
  useEffect(() => {
    api.accounts().then((list) => {
      const active = list.filter((a) => !a.archived);
      setAccounts(active);
      setAccountId(active[0]?.id ?? '');
    });
    api.categories().then(setCategories);
    loadHistory();
  }, []);

  const runPreview = async (opts: { mapping?: CsvMapping | null; invert?: boolean | null; f?: typeof file; acc?: number | '' } = {}) => {
    const f = opts.f ?? file;
    const acc = opts.acc ?? accountId;
    if (!f || acc === '') return;
    setBusy(true); setError(''); setDone(null);
    try {
      const p = await api.importPreview({ accountId: acc, fileName: f.name, content: f.content, mapping: opts.mapping, invert: opts.invert });
      setPreview(p);
      setRows(p.rows);
    } catch (e) {
      setError((e as Error).message); setPreview(null); setRows([]);
    } finally {
      setBusy(false);
    }
  };

  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 5_000_000) return setError('Arquivo muito grande (máx. 5 MB)');
    const loaded = { name: f.name, content: await readText(f) };
    setFile(loaded);
    runPreview({ f: loaded });
  };

  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); pickFile(e.dataTransfer.files[0]); };

  const update = (key: number, patch: Partial<ImportRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const selected = rows.filter((r) => r.include);
  const allChecked = rows.length > 0 && selected.length === rows.length;
  const income = selected.filter((r) => r.type === 'income').reduce((s, r) => s + r.amount, 0);
  const expense = selected.filter((r) => r.type === 'expense').reduce((s, r) => s + r.amount, 0);
  const counts = rows.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {} as Record<string, number>);

  const commit = async () => {
    if (!preview || !file || accountId === '' || !selected.length) return;
    setBusy(true); setError('');
    try {
      const r = await api.importCommit({
        accountId, fileName: file.name, format: preview.format,
        rows: selected.map(({ date, description, amount, type, categoryId, externalId }) => ({ date, description, amount, type, categoryId, externalId })),
      });
      setDone(r);
      setPreview(null); setRows([]); setFile(null);
      loadHistory();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const undo = async (id: number, label: string) => {
    const ok = await confirm({ title: 'Desfazer importação?', message: <>As transações criadas por “{label}” serão excluídas.</>, confirmLabel: 'Desfazer importação' });
    if (!ok) return;
    const r = await api.undoImport(id);
    setDone(null);
    toast(`${r.removed} transações removidas`);
    loadHistory();
  };

  const setMapping = (k: keyof CsvMapping, v: number | null) => {
    if (!preview?.mapping) return;
    let m: CsvMapping = { ...preview.mapping, [k]: v };
    if (k === 'amount' && v !== null) m = { ...m, credit: null, debit: null };
    if ((k === 'credit' || k === 'debit') && v !== null) m = { ...m, amount: null };
    runPreview({ mapping: m, invert: preview.inverted });
  };

  const account = accounts.find((a) => a.id === accountId);

  return (
    <>
      <section className="card import-source">
        <div className="row">
          <label>Importar para a conta
            <select value={accountId} onChange={(e) => { const v = Number(e.target.value); setAccountId(v); if (file) runPreview({ acc: v }); }}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.kind === 'credit_card' ? ' (cartão)' : ''}</option>)}
            </select>
          </label>
          <div />
        </div>
        <label
          className={`dropzone ${drag ? 'over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
        >
          <input type="file" accept=".ofx,.csv,.txt,text/csv" onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ''; }} />
          <span className="empty-icon">{file ? <FileText size={22} /> : <UploadCloud size={22} />}</span>
          <strong>{file ? file.name : 'Arraste o arquivo aqui ou clique para escolher'}</strong>
          <span className="muted small">OFX ou CSV do internet banking ou do app do cartão. Nada é gravado até você confirmar.</span>
        </label>
      </section>

      {error && <div className="error"><AlertCircle size={16} />{error}</div>}

      {done && (
        <div className="alert success">
          <CheckCircle2 size={18} />
          <span><strong>{done.inserted} transações importadas</strong>{done.skipped > 0 && <span className="muted"> · {done.skipped} ignoradas (já existiam)</span>}</span>
          <div className="grow" />
          {done.importId && <button className="btn ghost sm" onClick={() => undo(done.importId!, 'importação recém-feita')}><Undo2 size={14} />Desfazer</button>}
        </div>
      )}

      {preview?.format === 'csv' && preview.mapping && (
        <section className="card">
          <CardHead title="Colunas do CSV" icon={Columns3} sub="Detectadas automaticamente. Ajuste se algo estiver trocado." />
          <div className="mapping">
            {([
              ['date', 'Data'], ['description', 'Descrição'], ['amount', 'Valor (com sinal)'], ['credit', 'ou: Crédito'], ['debit', 'e: Débito'],
            ] as const).map(([k, label]) => (
              <label key={k}>{label}
                <select value={preview.mapping![k] ?? ''} onChange={(e) => setMapping(k, e.target.value === '' ? null : Number(e.target.value))}>
                  {(k === 'amount' || k === 'credit' || k === 'debit') && <option value="">—</option>}
                  {preview.headers.map((h, i) => <option key={i} value={i}>{h}{preview.sample[0]?.[i] ? ` (ex.: ${preview.sample[0][i].slice(0, 18)})` : ''}</option>)}
                </select>
              </label>
            ))}
          </div>
          <label className="check" style={{ marginTop: 12 }}>
            <input type="checkbox" checked={preview.inverted} onChange={(e) => runPreview({ mapping: preview.mapping, invert: e.target.checked })} />
            Inverter sinais (no arquivo, as compras aparecem como valores positivos)
            {account?.kind === 'credit_card' && <span className="muted small"> · comum em faturas de cartão</span>}
          </label>
        </section>
      )}

      {preview && preview.errors.length > 0 && (
        <details className="card">
          <summary className="warn"><AlertTriangle size={15} style={{ verticalAlign: -2, marginRight: 6 }} />{preview.errors.length} linha(s) não puderam ser lidas</summary>
          <ul className="small muted">{preview.errors.slice(0, 50).map((e, i) => <li key={i}>Linha {e.line}: {e.message}</li>)}</ul>
        </details>
      )}

      {preview && rows.length > 0 && (
        <section className="card table-wrap">
          <div className="import-head">
            <div className="muted small">
              {rows.length} lançamentos no arquivo
              {(['new', 'possible_duplicate', 'duplicate', 'payment'] as const).filter((s) => counts[s]).map((s) => ` · ${counts[s]} ${STATUS[s].label.toLowerCase()}`)}
            </div>
            <div className="muted small">Possíveis duplicatas e pagamentos de fatura vêm desmarcados. Revise antes de importar.</div>
          </div>
          <table>
            <thead>
              <tr>
                <th style={{ width: 32 }}><input type="checkbox" checked={allChecked} onChange={(e) => setRows(rows.map((r) => ({ ...r, include: e.target.checked })))} aria-label="Selecionar todas" /></th>
                <th>Data</th><th>Descrição</th><th>Categoria</th><th className="right">Valor</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={r.include ? '' : 'paused'}>
                  <td><input type="checkbox" checked={r.include} onChange={(e) => update(r.key, { include: e.target.checked })} aria-label="Importar esta linha" /></td>
                  <td className="num muted">{dateBR(r.date)}</td>
                  <td>
                    {r.description}
                    {r.status !== 'new' && (
                      <span
                        className={`status ${STATUS[r.status].cls}`}
                        style={{ marginLeft: 8 }}
                        title={r.status === 'possible_duplicate' && r.match ? `Parecida com "${r.match.description}" em ${dateBR(r.match.date)}` : STATUS[r.status].hint}
                      >{STATUS[r.status].label}</span>
                    )}
                    {r.status === 'possible_duplicate' && r.match && (
                      <div className="muted small">Já existe “{r.match.description}” em {dateBR(r.match.date)} com o mesmo valor</div>
                    )}
                  </td>
                  <td>
                    <select className="compact" value={r.categoryId ?? ''} onChange={(e) => update(r.key, { categoryId: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">Sem categoria</option>
                      {categories.filter((c) => c.type === r.type).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </td>
                  <td className={`right num amount ${r.type === 'income' ? 'in' : ''}`}>{r.type === 'income' ? '+' : '−'} {money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="import-foot">
            <span className="muted num">
              <strong style={{ color: 'var(--text)' }}>{selected.length}</strong> selecionadas · <span className="pos">+{money(income)}</span> · −{money(expense)}
            </span>
            <div className="grow" />
            <button className="btn ghost" onClick={() => { setPreview(null); setRows([]); setFile(null); }}>Cancelar</button>
            <button className="btn primary" disabled={busy || !selected.length} onClick={commit}>
              <Download size={16} />{busy ? 'Importando…' : `Importar ${selected.length} transações`}
            </button>
          </div>
        </section>
      )}

      {preview && rows.length === 0 && !busy && <div className="card"><EmptyState icon={FileText} title="Nenhuma transação encontrada no arquivo" /></div>}

      <section className="card">
        <CardHead title="Importações anteriores" icon={History} sub="Cada importação pode ser desfeita por inteiro" />
        {history.length === 0 ? <EmptyState icon={History} title="Nenhuma importação ainda" /> : (
          <ul className="transfer-list">
            {history.map((h) => (
              <li key={h.id}>
                <span className="tx-icon" style={{ background: 'var(--brand-soft)', color: 'var(--brand-ink)' }}><FileText size={16} /></span>
                <span className="grow" style={{ minWidth: 0 }}>
                  <strong style={{ fontWeight: 550 }}>{h.fileName}</strong> <span className="muted small">→ {h.accountName}</span>
                  <div className="muted small">
                    {h.count} transações{h.firstDate && ` de ${dateBR(h.firstDate)} a ${dateBR(h.lastDate!)}`} · importado em {dateBR(h.createdAt.slice(0, 10))}
                  </div>
                </span>
                <button className="btn ghost sm" onClick={() => undo(h.id, h.fileName)} disabled={h.count === 0}><Undo2 size={14} />Desfazer</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
