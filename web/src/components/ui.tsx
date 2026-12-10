import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Minus, XCircle, type LucideIcon } from 'lucide-react';
import { currentMonth, monthLabel, shiftMonth } from '../format';

/* ───────────── marca ───────────── */

export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 17.5 9.5 12l3.5 3.5L20 8.5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15 8.5h5v5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark"><Logo /></span>
      Finanças
    </div>
  );
}

/** Fecha o modal com a tecla Esc. */
export function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Com um diálogo de confirmação por cima, o Esc fecha só o diálogo.
      if (e.key === 'Escape' && !document.querySelector('[role="alertdialog"]')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

/* ───────────── layout ───────────── */

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions}
    </header>
  );
}

export function MonthPicker({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="month-picker">
      <button className="btn subtle sm icon" onClick={() => onChange(shiftMonth(month, -1))} aria-label="Mês anterior"><ChevronLeft size={16} /></button>
      <button className="btn subtle sm label" onClick={() => onChange(currentMonth())} title="Voltar para o mês atual">
        <CalendarDays size={15} />{monthLabel(month, 'long')}
      </button>
      <button className="btn subtle sm icon" onClick={() => onChange(shiftMonth(month, 1))} aria-label="Próximo mês"><ChevronRight size={16} /></button>
    </div>
  );
}

export function CardHead({ title, sub, icon: Icon, children }: { title: string; sub?: ReactNode; icon?: LucideIcon; children?: ReactNode }) {
  return (
    <div className="card-head">
      <div>
        <h3>{Icon && <Icon size={17} className="muted" />}{title}</h3>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {children}
    </div>
  );
}

/* ───────────── indicadores ───────────── */

type Tone = 'pos' | 'neg' | 'warn' | 'brand';

/** Variação percentual vs. período anterior. `goodWhenUp` define se subir é bom. */
export function Delta({ current, previous, goodWhenUp = true }: { current: number; previous: number; goodWhenUp?: boolean }) {
  if (!previous) return null;
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  if (!Number.isFinite(pct)) return null;
  const flat = Math.abs(pct) < 0.5;
  const up = pct > 0;
  const cls = flat ? 'flat' : up === goodWhenUp ? 'good' : 'bad';
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`delta ${cls}`} title="Comparado ao mês anterior">
      <Icon size={13} strokeWidth={2.5} />{Math.abs(pct).toLocaleString('pt-BR', { maximumFractionDigits: pct > -10 && pct < 10 ? 1 : 0 })}%
    </span>
  );
}

export function StatCard({ label, value, icon: Icon, tone, foot, className = '' }: {
  label: string; value: ReactNode; icon: LucideIcon; tone?: Tone; foot?: ReactNode; className?: string;
}) {
  return (
    <div className={`card stat ${className}`}>
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        <span className={`stat-icon ${tone ?? ''}`}><Icon size={18} /></span>
      </div>
      <div className="stat-value num">{value}</div>
      {foot && <div className="stat-foot">{foot}</div>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon size={22} /></span>
      <strong>{title}</strong>
      {text && <span className="small">{text}</span>}
      {action && <div style={{ marginTop: 10 }}>{action}</div>}
    </div>
  );
}

export function Skeleton({ h = 16, w = '100%' }: { h?: number; w?: number | string }) {
  return <div className="skeleton" style={{ height: h, width: w }} />;
}

/* ───────────── confirmação + toasts ───────────── */

interface ConfirmOptions { title: string; message?: ReactNode; confirmLabel?: string; danger?: boolean }
interface Toast { id: number; kind: 'success' | 'error'; text: string; action?: { label: string; run: () => void } }

const FeedbackCtx = createContext<{
  confirm: (o: ConfirmOptions) => Promise<boolean>;
  toast: (text: string, kind?: Toast['kind'], action?: Toast['action']) => void;
} | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setDialog({ ...o, resolve })), []);
  const toast = useCallback((text: string, kind: Toast['kind'] = 'success', action?: Toast['action']) => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, kind, text, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 7000 : 3500);
  }, []);

  const close = (v: boolean) => { dialog?.resolve(v); setDialog(null); };

  useEffect(() => {
    if (!dialog) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <FeedbackCtx.Provider value={{ confirm, toast }}>
      {children}
      {dialog && (
        <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close(false)}>
          <div className="card modal dialog" role="alertdialog" aria-modal="true" aria-labelledby="dlg-title">
            {dialog.danger !== false && <span className="dialog-icon"><AlertTriangle size={22} /></span>}
            <h3 id="dlg-title">{dialog.title}</h3>
            {dialog.message && <p>{dialog.message}</p>}
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => close(false)}>Cancelar</button>
              <button className={`btn ${dialog.danger === false ? 'primary' : 'danger-solid'}`} onClick={() => close(true)} autoFocus>
                {dialog.confirmLabel ?? 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.kind === 'success' ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
            <span>{t.text}</span>
            {t.action && (
              <button className="btn" onClick={() => { t.action!.run(); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>{t.action.label}</button>
            )}
          </div>
        ))}
      </div>
    </FeedbackCtx.Provider>
  );
}

export function useFeedback() {
  const ctx = useContext(FeedbackCtx);
  if (!ctx) throw new Error('useFeedback fora do FeedbackProvider');
  return ctx;
}
