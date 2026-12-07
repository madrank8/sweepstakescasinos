/**
 * Evidence run dashboard: which brands have raw captures, which have CSV rows,
 * and what the last run reached. No network, no browser.
 *
 *   npm run evidence:status
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const EVIDENCE = join(ROOT, 'evidence');
const RAW = join(EVIDENCE, 'raw');

const csvPath = join(EVIDENCE, 'testing-results.csv');
const rows = existsSync(csvPath)
  ? readFileSync(csvPath, 'utf8').trim().split('\n').slice(1).map((l) => l.split(',')[0])
  : [];

const brands = existsSync(join(ROOT, 'src/data/testingBrands.ts'))
  ? [...readFileSync(join(ROOT, 'src/data/testingBrands.ts'), 'utf8').matchAll(/'([a-z-]+)'/g)].map((m) => m[1])
  : [];

console.log('\nbrand                 raw captures   csv row   last run\n' + '-'.repeat(62));
let done = 0;
for (const slug of brands) {
  const dir = join(RAW, slug);
  const shots = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.png') && !f.includes('-full')).length : 0;
  const hasRow = rows.includes(slug);
  const lastPath = join(EVIDENCE, slug, 'LAST-RUN.json');
  let last = '—';
  if (existsSync(lastPath)) {
    try {
      const j = JSON.parse(readFileSync(lastPath, 'utf8'));
      last = `${j.row.could_test} @ ${j.at.slice(0, 16)}`;
    } catch { last = 'unreadable'; }
  }
  if (hasRow) done++;
  console.log(`${slug.padEnd(20)}  ${String(shots).padStart(12)}   ${hasRow ? 'yes' : '  —'}     ${last}`);
}
console.log('-'.repeat(62));
console.log(`${done}/${brands.length} brands have a CSV row · ${brands.filter((b) => existsSync(join(RAW, b))).length} have raw captures\n`);
