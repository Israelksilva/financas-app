// Substitui `node:sqlite` na demonstração, usando sql.js.
export const DB_KEY = 'financas.demo.db';
export const state: { SQL: any; db: any } = { SQL: null, db: null };

export class DatabaseSync {
  constructor() {
    const saved = localStorage.getItem(DB_KEY);
    state.db = new state.SQL.Database(saved ? Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)) : undefined);
  }
  exec(sql: string) { state.db.exec(sql); }
  close() { state.db.close(); }
  prepare(sql: string) {
    const query = (params: unknown[]) => {
      const stmt = state.db.prepare(sql);
      try {
        stmt.bind(params);
        const rows: any[] = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        return rows;
      } finally {
        stmt.free();
      }
    };
    return {
      all: (...p: unknown[]) => query(p),
      get: (...p: unknown[]) => query(p)[0],
      run: (...p: unknown[]) => {
        query(p);
        const changes = state.db.getRowsModified();
        const lastInsertRowid = state.db.exec('SELECT last_insert_rowid()')[0].values[0][0];
        return { changes, lastInsertRowid };
      },
    };
  }
}

export function save() {
  const bytes: Uint8Array = state.db.export();
  state.db.exec('PRAGMA foreign_keys = ON'); // o export() reabre o banco e perde o PRAGMA
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  try {
    localStorage.setItem(DB_KEY, btoa(text));
  } catch {
    console.warn('Sem espaço no navegador: as alterações valem só até fechar a página.');
  }
}
