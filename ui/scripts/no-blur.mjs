// Fails the build if any CSS/TS/TSX in ui/src uses CSS blur.
// Liquid Glass must be WebGL2/shader based (ARCHITECTURE.md §7).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const BAD = /backdrop-filter|-webkit-backdrop-filter|filter\s*:\s*[^;]*blur\(|backdropFilter|filter\s*=\s*['"`][^'"`]*blur\(/i;
const hits = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(css|ts|tsx|html)$/.test(name)) {
      readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
        if (BAD.test(line)) hits.push(`${p}:${i + 1}: ${line.trim()}`);
      });
    }
  }
}
walk(new URL('../src', import.meta.url).pathname);
const pub = new URL('../public', import.meta.url).pathname;
if (existsSync(pub)) walk(pub);
if (hits.length) {
  console.error('CSS blur is not allowed (use the WebGL2 Liquid Glass layer):\n' + hits.join('\n'));
  process.exit(1);
}
console.log('no-blur check: OK');
