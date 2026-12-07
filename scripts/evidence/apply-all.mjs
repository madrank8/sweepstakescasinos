/** Apply reported + facts blocks to every brand that has usable data. */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const dry = process.argv.includes('--dry-run');
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').split('=')[1]?.split(',');
const brands = [...readFileSync('src/data/testingBrands.ts', 'utf8').matchAll(/slug: '([a-z-]+)'/g)].map((m) => m[1]);

let applied = 0, skipped = [];
for (const slug of brands) {
  if (only?.length && !only.includes(slug)) continue;
  const rep = existsSync(`evidence/reported/${slug}.json`);
  const facts = existsSync(`evidence/competitors/${slug}.json`);
  let note = [];
  if (rep) {
    const r = JSON.parse(readFileSync(`evidence/reported/${slug}.json`, 'utf8'));
    const usable = r.items.filter((i) => i.text?.length > 110 && i.url && /payout|redeem|redemption|withdraw|cash ?out|kyc|support|paid|delay|verif/i.test(i.text));
    note.push(`rep:${r.counts.reddit + r.counts.trustpilot}/usable:${usable.length}`);
    if (usable.length >= 2) { spawnSync('node', ['scripts/evidence/apply-reported.mjs', '--slug', slug, ...(dry ? ['--dry-run'] : [])], { stdio: 'inherit' }); applied++; }
    else skipped.push(`${slug} (reports<2)`);
  } else skipped.push(`${slug} (no dossier)`);
  if (facts) {
    const f = JSON.parse(readFileSync(`evidence/competitors/${slug}.json`, 'utf8'));
    note.push(`facts:${f.facts.length}`);
    if (f.facts.length >= 2) { spawnSync('node', ['scripts/evidence/apply-facts.mjs', '--slug', slug, ...(dry ? ['--dry-run'] : [])], { stdio: 'inherit' }); }
    else skipped.push(`${slug} (facts<2)`);
  } else skipped.push(`${slug} (no facts)`);
  console.log(`${slug.padEnd(16)} ${note.join(' ')}`);
}
console.log(`\n${dry ? '[dry-run] ' : ''}applied=${applied} skipped:\n  ${skipped.join('\n  ')}`);
