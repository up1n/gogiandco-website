// 1. Copies the ZIP-to-miles table from the website (../zip-miles.js) into src/zipmiles.js, so the cart and the Worker use the same miles.
// 2. Puts the Worker into one file, dist/worker.js, for pasting into Cloudflare's online editor.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const site = readFileSync(new URL('../zip-miles.js', import.meta.url), 'utf8');
const at = site.indexOf('window.GOGI_ZIP_MILES=');
if (at < 0) throw new Error('zip-miles.js format changed');
const table = site.slice(at + 'window.GOGI_ZIP_MILES='.length).trim().replace(/;$/, '');
writeFileSync(new URL('src/zipmiles.js', import.meta.url), '// Generated from ../../zip-miles.js by orders/bundle.mjs. Do not edit by hand.\nexport default ' + table + ';\n');
const read = f => readFileSync(new URL('src/' + f, import.meta.url), 'utf8');
const strip = (js, line) => { if (!js.includes(line)) throw new Error('import line not found: ' + line); return js.replace(line, ''); };
const zip = read('zipmiles.js').replace('export default ', 'const ZIP_MILES = ');
const pricing = strip(read('pricing.js'), "import ZIP_MILES from './zipmiles.js';").replace(/^export /gm, '');
const main = strip(read('index.js'), "import { quote, unitPrice } from './pricing.js';");
mkdirSync(new URL('dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('dist/worker.js', import.meta.url), '// Built by bundle.mjs. Edit src/, not this file.\n' + zip + '\n' + pricing + '\n' + main);
