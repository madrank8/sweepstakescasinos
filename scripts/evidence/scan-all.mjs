/** Scan competitors for every brand, politely spaced. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const force = process.argv.includes('--force');
const brands = [...readFileSync('src/data/testingBrands.ts', 'utf8').matchAll(/slug: '([a-z-]+)'/g)].map((m) => m[1]);
for (const slug of brands) {
  const out = join(process.cwd(), 'evidence', 'competitors', `${slug}.json`);
  if (existsSync(out) && !force) { console.log(`${slug}: have facts, skip`); continue; }
  const r = spawnSync('node', ['scripts/evidence/competitor-scan.mjs', '--slug', slug], { stdio: 'inherit' });
  if (r.status !== 0) console.log(`${slug}: failed (${r.status})`);
  await new Promise((res) => setTimeout(res, 4000));
}
