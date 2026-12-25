// Puts the Worker and the dashboard page into one file, dist/worker.js, for pasting into Cloudflare's online editor.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const read = f => readFileSync(new URL('src/' + f, import.meta.url), 'utf8');
const line = "import PAGE from './dashboard.html';", js = read('index.js');
if (!js.includes(line)) throw new Error('import line not found');
mkdirSync(new URL('dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('dist/worker.js', import.meta.url), '// Built by bundle.mjs. Edit src/, not this file.\n' + js.replace(line, () => 'const PAGE = ' + JSON.stringify(read('dashboard.html')) + ';'));
