// Turns a backup file (from backup.gs) into SQL that rebuilds the order database.
//   node security/restore.mjs gogi-orders-2027-01-03.json > restore.sql
//   npx wrangler d1 execute gogi-orders --remote --file restore.sql     (into a NEW, empty database)
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../orders/src/index.js', import.meta.url), 'utf8');
const schema = [...src.slice(src.indexOf('const SCHEMA'), src.indexOf('];')).matchAll(/[`'](CREATE [\s\S]*?)[`'],?\n/g)].map(m => m[1]);
if (schema.length < 3) throw new Error('could not read the tables from orders/src/index.js');
const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const sql = v => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replaceAll("'", "''") + "'");
const col = c => { if (!/^[a-z_]+$/.test(c)) throw new Error('odd column name: ' + c); return c; };
const out = schema.map(s => s + ';');
for (const table of ['orders', 'notices', 'requests', 'mailed']) for (const row of data[table] || []) {
  const cols = Object.keys(row).map(col);
  out.push(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(c => sql(row[c])).join(', ')});`);
}
console.log(out.join('\n'));
