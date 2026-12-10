import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowLeftRight, FileUp, LayoutDashboard, LogOut, Menu, Repeat, Tags, Target, UserCog, Wallet, type LucideIcon } from 'lucide-react';
import { api, getToken, setToken, setUnauthorizedHandler, type User } from './api';
import { currentMonth } from './format';
import { Brand, MonthPicker, PageHeader, Skeleton } from './components/ui';
import Login from './pages/Login';

// Cada tela é baixada só quando aberta (os gráficos pesam e não são usados no login).
const DashboardPage = lazy(() => import('./pages/Dashboard'));
const TransactionsPage = lazy(() => import('./pages/Transactions'));
const CategoriesPage = lazy(() => import('./pages/Categories'));
const RecurrencesPage = lazy(() => import('./pages/Recurrences'));
const AccountsPage = lazy(() => import('./pages/Accounts'));
const ImportPage = lazy(() => import('./pages/Import'));
const GoalsPage = lazy(() => import('./pages/Goals'));
const ProfilePage = lazy(() => import('./pages/Profile'));

type Tab = 'dashboard' | 'transactions' | 'accounts' | 'import' | 'recurrences' | 'categories' | 'goals' | 'profile';

const PAGES: Record<Tab, { label: string; icon: LucideIcon; title: string; subtitle: string; monthly?: boolean }> = {
  dashboard: { label: 'Visão geral', icon: LayoutDashboard, title: 'Visão geral', subtitle: 'Resumo das suas finanças no mês', monthly: true },
  transactions: { label: 'Transações', icon: ArrowLeftRight, title: 'Transações', subtitle: 'Todas as entradas e saídas do mês', monthly: true },
  accounts: { label: 'Contas e cartões', icon: Wallet, title: 'Contas e cartões', subtitle: 'Saldos, faturas e transferências' },
  goals: { label: 'Metas', icon: Target, title: 'Metas de economia', subtitle: 'Junte dinheiro para o que importa, com prazo e ritmo' },
  recurrences: { label: 'Recorrentes', icon: Repeat, title: 'Recorrentes', subtitle: 'Lançamentos fixos que se repetem automaticamente' },
  categories: { label: 'Orçamentos', icon: Tags, title: 'Categorias e orçamentos', subtitle: 'Limites de gasto por categoria', monthly: true },
  import: { label: 'Importar extrato', icon: FileUp, title: 'Importar extrato', subtitle: 'Traga lançamentos de arquivos OFX ou CSV do seu banco' },
  profile: { label: 'Minha conta', icon: UserCog, title: 'Minha conta', subtitle: 'Senha e exclusão dos seus dados' },
};

const NAV: { section: string; items: Tab[] }[] = [
  { section: 'Geral', items: ['dashboard', 'transactions', 'accounts'] },
  { section: 'Planejamento', items: ['goals', 'categories', 'recurrences'] },
  { section: 'Ferramentas', items: ['import', 'profile'] },
];

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');

// A tela aberta fica no endereço (#/metas…): recarregar e o botão voltar funcionam.
const SLUGS: Record<Tab, string> = {
  dashboard: '', transactions: 'transacoes', accounts: 'contas', goals: 'metas',
  categories: 'orcamentos', recurrences: 'recorrentes', import: 'importar', profile: 'perfil',
};
const tabFromHash = (): Tab => {
  const slug = window.location.hash.replace(/^#\/?/, '');
  return (Object.keys(SLUGS) as Tab[]).find((t) => SLUGS[t] === slug) ?? 'dashboard';
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(!!getToken());
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [month, setMonth] = useState(currentMonth());
  const [navOpen, setNavOpen] = useState(false);

  const logout = () => { setToken(null); setUser(null); window.location.hash = ''; };

  useEffect(() => {
    const onHashChange = () => { setTab(tabFromHash()); setNavOpen(false); };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!getToken()) return;
    api.me().then(setUser).catch(logout).finally(() => setLoading(false));
  }, []);

  useEffect(() => { document.title = user ? `${PAGES[tab].title} · Finanças` : 'Finanças'; }, [tab, user]);

  if (loading) return <div className="center muted">Carregando…</div>;
  if (!user) return <Login onAuth={(token, u) => { setToken(token); setUser(u); }} />;

  const page = PAGES[tab];
  const go = (t: Tab) => { window.location.hash = `/${SLUGS[t]}`; setTab(t); setNavOpen(false); window.scrollTo({ top: 0 }); };

  return (
    <div className={`app ${navOpen ? 'nav-open' : ''}`}>
      <aside className="sidebar" aria-label="Navegação principal">
        <Brand />
        {NAV.map((group) => (
          <div key={group.section}>
            <h4 className="nav-label">{group.section}</h4>
            <nav className="nav">
              {group.items.map((id) => {
                const Icon = PAGES[id].icon;
                return (
                  <button key={id} className={`nav-item ${tab === id ? 'active' : ''}`} onClick={() => go(id)} aria-current={tab === id ? 'page' : undefined}>
                    <Icon size={18} />{PAGES[id].label}
                  </button>
                );
              })}
            </nav>
          </div>
        ))}
        <div className="sidebar-foot">
          <div className="user-chip">
            <span className="avatar">{initials(user.name)}</span>
            <div className="who">
              <strong>{user.name}</strong>
              <span className="muted small">{user.email}</span>
            </div>
            <button className="btn subtle sm icon" onClick={logout} title="Sair" aria-label="Sair"><LogOut size={16} /></button>
          </div>
        </div>
      </aside>
      <div className="overlay-nav" onClick={() => setNavOpen(false)} />

      <div className="main">
        <div className="mobile-bar">
          <button className="btn subtle icon" onClick={() => setNavOpen(true)} aria-label="Abrir menu"><Menu size={20} /></button>
          <Brand />
        </div>

        <main className="page">
          <PageHeader
            title={page.title}
            subtitle={page.subtitle}
            actions={page.monthly ? <MonthPicker month={month} onChange={setMonth} /> : undefined}
          />
          <Suspense fallback={<Skeleton h={320} />}>
            {tab === 'dashboard' && <DashboardPage month={month} onNavigate={go} />}
            {tab === 'transactions' && <TransactionsPage month={month} />}
            {tab === 'accounts' && <AccountsPage />}
            {tab === 'import' && <ImportPage />}
            {tab === 'goals' && <GoalsPage />}
            {tab === 'profile' && <ProfilePage user={user} onDeleted={logout} />}
            {tab === 'recurrences' && <RecurrencesPage />}
            {tab === 'categories' && <CategoriesPage month={month} />}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
