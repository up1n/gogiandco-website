// Copies only the public website files into hosting/public. Anything it doesn't recognise stops the build, so private files can't slip out.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..'), out = join(here, 'public');
const PUBLIC_DIRS = ['cookbook', 'film', 'fonts', 'media'];
const PRIVATE = ['.github', '.gitignore', '.nojekyll', 'CNAME', 'counter', 'hosting', 'orders', 'security'];
const TYPES = ['.css', '.glb', '.html', '.ico', '.jpg', '.js', '.mp4', '.pdf', '.png', '.svg', '.txt', '.webp', '.woff2', '.xml'];
const MAX = 25 * 1024 * 1024; // Cloudflare's limit for one file

const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const publish = [], unknown = [];
for (const f of files) {
  const top = f.split('/')[0];
  if (PRIVATE.includes(top)) continue;
  const known = (top === f || PUBLIC_DIRS.includes(top)) && TYPES.includes(extname(f)) && statSync(join(root, f)).size <= MAX;
  (known ? publish : unknown).push(f);
}
if (unknown.length || !publish.includes('index.html')) {
  console.error('Stopped. Not known to be website files, or too large:\n' + unknown.join('\n') + '\nAdd them to hosting/build.mjs as public or private.');
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
for (const f of publish) { mkdirSync(dirname(join(out, f)), { recursive: true }); cpSync(join(root, f), join(out, f)); }
cpSync(join(here, '_headers'), join(out, '_headers'));
console.log(`${publish.length} website files ready.`);
