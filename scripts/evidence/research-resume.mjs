/** Re-harvest only brands whose dossier has zero Reddit items; idempotent. */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const brands = [...readFileSync('src/data/testingBrands.ts', 'utf8').matchAll(/slug: '([a-z-]+)'/g)].map((m) => m[1]);
for (const slug of brands) {
  const p = `evidence/reported/${slug}.json`;
  if (existsSync(p) && JSON.parse(readFileSync(p, 'utf8')).counts.reddit > 0) continue;
  console.log(`\n=== ${slug}`);
  spawnSync('node', ['scripts/evidence/reddit-research.mjs', '--slug', slug, '--force'], { stdio: 'inherit' });
  await new Promise((r) => setTimeout(r, 15000));
}
console.log('\nresume complete');
