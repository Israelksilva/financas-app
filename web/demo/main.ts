// Entrada da demonstração (GitHub Pages): o código do servidor roda dentro do navegador,
// com SQLite em WebAssembly. Os dados ficam só no localStorage de quem visita.
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { state, save, DB_KEY } from './sqlite';

const TOKEN_KEY = 'financas.token';

async function start() {
  (globalThis as any).process = { env: {} };
  state.SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const firstVisit = !localStorage.getItem(DB_KEY);

  const { router } = await import('../../server/src/routes');
  if (firstVisit) {
    await import('../../server/src/seed');
    save();
    localStorage.removeItem(TOKEN_KEY);
  }

  // As chamadas para /api são atendidas aqui mesmo, sem rede.
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (typeof input !== 'string' || !input.startsWith('/api/')) return realFetch(input, init);
    const res = (router as any).dispatch(input.slice(4), init ?? {}) as Response;
    save();
    return res;
  };

  // Entra direto com o usuário de demonstração.
  if (!localStorage.getItem(TOKEN_KEY)) {
    const res = await window.fetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'demo@demo.com', password: 'demo123' }),
    });
    if (res.ok) localStorage.setItem(TOKEN_KEY, (await res.json()).token);
  }

  await import('../src/main');
  banner();
}

function banner() {
  const bar = document.createElement('div');
  bar.style.cssText = 'padding:8px 16px;text-align:center;font:13px/1.5 system-ui,sans-serif;background:#1e1b4b;color:#fff';
  bar.append('Demonstração: os dados ficam só neste navegador. Login: demo@demo.com / demo123 ');
  const reset = document.createElement('button');
  reset.textContent = 'Reiniciar dados';
  reset.style.cssText = 'margin-left:8px;cursor:pointer;font:inherit;color:inherit;background:none;border:1px solid #fff8;border-radius:6px;padding:1px 8px';
  reset.onclick = () => {
    localStorage.removeItem(DB_KEY);
    localStorage.removeItem(TOKEN_KEY);
    location.reload();
  };
  bar.append(reset);
  document.body.prepend(bar);
}

start().catch((e) => {
  console.error(e);
  document.getElementById('root')!.textContent = 'Não foi possível carregar a demonstração. Recarregue a página.';
});
