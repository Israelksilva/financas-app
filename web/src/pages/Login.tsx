import { useState, type FormEvent } from 'react';
import { AlertCircle, CreditCard, FileUp, Lock, Mail, PieChart, Repeat, User as UserIcon } from 'lucide-react';
import { api, type User } from '../api';
import { Brand } from '../components/ui';

export default function Login({ onAuth }: { onAuth: (token: string, user: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      const r = mode === 'login' ? await api.login(form) : await api.register(form);
      onAuth(r.token, r.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const isLogin = mode === 'login';

  return (
    <div className="auth-page">
      <aside className="auth-aside">
        <Brand />
        <div>
          <h2>Suas finanças, claras e sob controle.</h2>
          <p>Acompanhe contas e cartões, defina orçamentos e entenda para onde vai cada real, tudo em um só lugar.</p>
          <ul className="auth-features">
            <li><PieChart /> Dashboard com gastos por categoria</li>
            <li><CreditCard /> Faturas de cartão com fechamento e vencimento</li>
            <li><Repeat /> Lançamentos recorrentes automáticos</li>
            <li><FileUp /> Importação de extratos OFX e CSV</li>
          </ul>
        </div>
        <div className="auth-preview" aria-hidden>
          <small>Economia do mês</small>
          <strong>+ R$ 3.508,19</strong>
          <div className="auth-bars">
            {[55, 38, 70, 45, 82, 50, 90, 62].map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}
          </div>
        </div>
      </aside>

      <main className="auth-main">
        <form className="auth" onSubmit={submit}>
          <div>
            <h1>{isLogin ? 'Bem-vindo de volta' : 'Crie sua conta'}</h1>
            <p className="lead">{isLogin ? 'Entre para ver o resumo das suas finanças.' : 'Leva menos de um minuto. Já criamos suas categorias e uma conta.'}</p>
          </div>

          {!isLogin && (
            <label>Nome
              <span className="field-icon"><UserIcon size={16} /><input value={form.name} onChange={set('name')} placeholder="Como devemos te chamar?" required autoFocus /></span>
            </label>
          )}
          <label>E-mail
            <span className="field-icon"><Mail size={16} /><input type="email" value={form.email} onChange={set('email')} placeholder="voce@email.com" required autoFocus={isLogin} autoComplete="email" /></span>
          </label>
          <label>Senha
            <span className="field-icon"><Lock size={16} /><input type="password" value={form.password} onChange={set('password')} placeholder="Mínimo de 6 caracteres" required minLength={6} autoComplete={isLogin ? 'current-password' : 'new-password'} /></span>
          </label>

          {error && <div className="error"><AlertCircle size={16} />{error}</div>}

          <button className="btn primary" disabled={busy}>{busy ? 'Aguarde…' : isLogin ? 'Entrar' : 'Criar conta'}</button>
          <div className="auth-switch">
            {isLogin ? 'Ainda não tem conta?' : 'Já tem uma conta?'}{' '}
            <button type="button" className="btn link" onClick={() => { setMode(isLogin ? 'register' : 'login'); setError(''); }}>
              {isLogin ? 'Cadastre-se' : 'Entrar'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
