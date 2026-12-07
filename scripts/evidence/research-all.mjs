/** Run the player-report harvester for every brand, politely spaced. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const force = process.argv.includes('--force');
const brands = [...(await import('node:fs')).readFileSync('src/data/testingBrands.ts', 'utf8').matchAll(/slug: '([a-z-]+)'/g)].map((m) => m[1]);
for (const slug of brands) {
  const out = join(process.cwd(), 'evidence', 'reported', `${slug}.json`);
  if (existsSync(out) && !force) { console.log(`${slug}: have dossier, skip`); continue; }
  const r = spawnSync('node', ['scripts/evidence/reddit-research.mjs', '--slug', slug], { stdio: 'inherit' });
  if (r.status !== 0) console.log(`${slug}: failed (${r.status})`);
  await new Promise((res) => setTimeout(res, 4000));
}
