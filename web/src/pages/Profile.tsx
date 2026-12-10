import { useState, type FormEvent } from 'react';
import { KeyRound, Trash2 } from 'lucide-react';
import { api, setToken, type User } from '../api';
import { CardHead, useFeedback } from '../components/ui';

export default function ProfilePage({ user, onDeleted }: { user: User; onDeleted: () => void }) {
  const [passwords, setPasswords] = useState({ current: '', next: '', repeat: '' });
  const [deletePassword, setDeletePassword] = useState('');
  const [busy, setBusy] = useState(false);
  const { confirm, toast } = useFeedback();

  const set = (k: keyof typeof passwords) => (e: React.ChangeEvent<HTMLInputElement>) => setPasswords({ ...passwords, [k]: e.target.value });

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(false); }
  };

  const changePassword = (e: FormEvent) => {
    e.preventDefault();
    if (passwords.next !== passwords.repeat) return toast('As senhas novas não são iguais', 'error');
    run(async () => {
      const { token } = await api.changePassword({ currentPassword: passwords.current, newPassword: passwords.next });
      setToken(token);
      setPasswords({ current: '', next: '', repeat: '' });
      toast('Senha alterada');
    });
  };

  const deleteAccount = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await confirm({
      title: 'Excluir sua conta?',
      message: 'Todas as transações, contas, metas e orçamentos serão apagados. Não dá para desfazer.',
      confirmLabel: 'Excluir minha conta',
    });
    if (!ok) return;
    run(async () => {
      await api.deleteMe(deletePassword);
      toast('Conta excluída');
      onDeleted();
    });
  };

  return (
    <div className="two-col">
      <section className="card">
        <CardHead title="Trocar senha" icon={KeyRound} sub={user.email} />
        <form className="stack" onSubmit={changePassword}>
          <label>Senha atual<input type="password" value={passwords.current} onChange={set('current')} required autoComplete="current-password" /></label>
          <label>Nova senha<input type="password" value={passwords.next} onChange={set('next')} required minLength={6} autoComplete="new-password" /></label>
          <label>Repita a nova senha<input type="password" value={passwords.repeat} onChange={set('repeat')} required minLength={6} autoComplete="new-password" /></label>
          <button className="btn primary" disabled={busy}>Alterar senha</button>
        </form>
      </section>

      <section className="card">
        <CardHead title="Excluir conta" icon={Trash2} sub="Apaga todos os seus dados" />
        <form className="stack" onSubmit={deleteAccount}>
          <label>Confirme sua senha<input type="password" value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} required autoComplete="current-password" /></label>
          <button className="btn danger-solid" disabled={busy}>Excluir minha conta</button>
        </form>
      </section>
    </div>
  );
}
