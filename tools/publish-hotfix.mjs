#!/usr/bin/env node
// Publish a UI hotfix (docs/hotfixes.md). Usage:
//   node tools/publish-hotfix.mjs <bundle.js> "what it fixes" [--min 0.4.4] [--max 0.4.9]
// Writes hotfix/bundle-<id>.js + hotfix.json (id = previous + 1, sha256 set).
// Then commit + push both files to main — installed apps pick it up on
// next launch, download + verify it, and apply on restart/reload.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [bundleFile, notes, ...rest] = process.argv.slice(2);
if (!bundleFile || !notes) {
  console.error('usage: node tools/publish-hotfix.mjs <bundle.js> "notes" [--min x.y.z] [--max x.y.z]');
  process.exit(1);
}
const opt = (name) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};

const manifestPath = join(root, 'hotfix.json');
const prev = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { id: 0 };
const id = (prev.id ?? 0) + 1;

const bytes = readFileSync(bundleFile);
if (bytes.length > 2 * 1024 * 1024) {
  console.error(`bundle is ${(bytes.length / 1048576).toFixed(1)} MB — hotfix cap is 2 MB`);
  process.exit(1);
}
const sha256 = createHash('sha256').update(bytes).digest('hex');

mkdirSync(join(root, 'hotfix'), { recursive: true });
const rel = `hotfix/bundle-${id}.js`;
writeFileSync(join(root, rel), bytes);

const manifest = {
  id,
  url: `https://raw.githubusercontent.com/ChickentheDev/Portal-Terminal/main/${rel}`,
  sha256,
  notes,
  ...(opt('--min') ? { minVersion: opt('--min') } : {}),
  ...(opt('--max') ? { maxVersion: opt('--max') } : {}),
};
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`hotfix #${id}: ${rel} (${bytes.length} bytes, sha256 ${sha256.slice(0, 12)}…)`);
console.log('next: commit hotfix.json + ' + rel + ' and push to main.');
