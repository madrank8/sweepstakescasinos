/**
 * Bootstrap per-brand runner configs from the review sources.
 *
 * The Gemified tracking links currently fall back to google.com, so the runner
 * needs the operator's real site URL. Each review already cites the official
 * domain (usually in the "official site" line) — this extracts the most likely
 * domain and writes evidence/config/<slug>.json with a `entry` field for the
 * human to confirm. It never overwrites an existing config.
 *
 *   npm run evidence:bootstrap
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const CONFIG = join(ROOT, 'evidence/config');
mkdirSync(CONFIG, { recursive: true });

const NOISE = /sweepstakeswiz|google|trustpilot|facebook|twitter|x\.com|youtube|instagram|tiktok|linkedin|w3\.org|schema\.org|wikipedia|reddit|deadspin|casinoreviews|sweepstakescasinoreviews|gemified|vercel|gstatic|cloudflare|apple|play\.google/i;

let written = 0;
for (const file of readdirSync(join(ROOT, 'reviews')).filter((f) => f.endsWith('.html'))) {
  const slug = file.replace(/\.html$/, '');
  const target = join(CONFIG, `${slug}.json`);
  if (existsSync(target)) continue;
  const html = readFileSync(join(ROOT, 'reviews', file), 'utf8');
  const urls = [...html.matchAll(/https?:\/\/(?:www\.)?([a-z0-9-]+\.(?:com|casino|io|net|us|co))\b/gi)]
    .map((m) => m[1].toLowerCase())
    .filter((d) => !NOISE.test(d));
  if (!urls.length) continue;
  const tokens = slug.split('-');
  const scored = new Map();
  for (const d of urls) scored.set(d, (scored.get(d) ?? 0) + tokens.filter((t) => d.includes(t)).length * 5 + 1);
  const best = [...scored.entries()].sort((a, b) => b[1] - a[1])[0][0];
  writeFileSync(target, `${JSON.stringify({ entry: `https://${best}/`, confirmEntry: true }, null, 2)}\n`);
  console.log(`${slug.padEnd(18)} → https://${best}/`);
  written++;
}
console.log(`\n${written} config(s) written to evidence/config/ — confirm each domain before running.`);
