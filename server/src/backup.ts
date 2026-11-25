// Backup consistente do SQLite (VACUUM INTO funciona com o banco em uso).
// Uso: npm run backup            → grava em <pasta do banco>/backups
//      BACKUP_DIR=/caminho KEEP=30 npm run backup
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dbPath = resolve(process.env.DB_PATH ?? 'data/financas.db');
const dir = resolve(process.env.BACKUP_DIR ?? join(dirname(dbPath), 'backups'));
const keep = Number(process.env.KEEP ?? 14);
mkdirSync(dir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const target = join(dir, `financas-${stamp}.db`);

const db = new DatabaseSync(dbPath, { readOnly: true });
db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
db.close();
console.log(`Backup criado: ${target}`);

// Mantém só os `keep` mais recentes
const old = readdirSync(dir).filter((f) => /^financas-.*\.db$/.test(f)).sort().reverse().slice(keep);
for (const f of old) rmSync(join(dir, f));
if (old.length) console.log(`${old.length} backup(s) antigo(s) removido(s)`);
