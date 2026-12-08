/**
 * Competitor + terms scan: scrape what other review sites and the operator's
 * own pages say about a brand, and distill it into fact rows.
 *
 *   { field, value, quote, source, url, fetchedAt }
 *
 * Facts are stored per brand in evidence/competitors/<slug>.json and rendered
 * into reviews by apply-facts. Everything keeps its source so a human can
 * verify each cell in one click.
 *
 *   npm run evidence:scan -- --slug crown-coins [--force]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brandConfig } from './lib.mjs';

const args = process.argv.slice(2);
const get = (k) => { const i = args.indexOf(`--${k}`); return i === -1 ? null : args[i + 1]; };
const slug = get('slug');
const force = args.includes('--force');
if (!slug) { console.error('Usage: npm run evidence:scan -- --slug <brand>'); process.exit(1); }

const ROOT = process.cwd();
const OUT = join(ROOT, 'evidence', 'competitors');
mkdirSync(OUT, { recursive: true });
if (existsSync(join(OUT, `${slug}.json`)) && !force) { console.log(`${slug}: facts exist, skip (--force to redo)`); process.exit(0); }

const cfg = brandConfig(slug);
const brandName = cfg.brandName || slug.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const brandToken = new RegExp(brandName.split(' ')[0], 'i');

/** Third-party review sources cited by our own review. */
function competitorUrls() {
  const html = readFileSync(join(ROOT, 'reviews', `${slug}.html`), 'utf8');
  const urls = new Set();
  for (const m of html.matchAll(/href="(https?:\/\/[^"]+)"/g)) {
    const u = m[1].replace(/\/$/, '');
    if (/sweepstakeswiz\.com|trustpilot\.com|reddit\.com|facebook|twitter|x\.com|youtube|instagram|tiktok|linkedin|google|apple|schema\.org|w3\.org|fonts\./i.test(u)) continue;
    if (/deadspin\.com\/sweepstakes-casinos|sweepstakescasinoreviews\.com|casino\.us|sweeps\w*\.com|promo\w*\.com|play\w*\.com\/review/i.test(u)) urls.add(u);
  }
  if (cfg.entry) urls.add(cfg.entry.replace(/\/$/, ''));
  // Editorial additions: hand-picked competitor reviews + official rules pages.
  for (const u of cfg.extraSources || []) urls.add(u.replace(/\/$/, ''));
  return [...urls].slice(0, 10);
}

const JINA = (u) => `https://r.jina.ai/${u}`;

async function fetchText(url) {
  let res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/141 Safari/537.36', 'accept-language': 'en-US,en;q=0.9' } }).catch(() => null);
  if (res?.ok) return await res.text();
  res = await fetch(JINA(url)).catch(() => null);
  if (res?.ok) return await res.text();
  return '';
}

const clean = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** Sentences worth scanning, from the whole text. */
function sentences(text) {
  return text.split(/(?<=[.!?])\s+|\n+/).map(clean)
    .filter((s) => s.length > 20 && s.length < 400)
    .filter((s) => !/function\s|var\s+\w|=>|\{|\}|<script|stars\(/i.test(s));
}

const PATTERNS = [
  { field: 'welcome_bonus', re: /(\d[\d,.]{1,12})\s*(?:free\s*)?(?:GC|gold\s*coins?)[^.\n]{0,60}?(\d[\d,.]{1,12})\s*(?:free\s*)?(?:SC|sweeps?\s*coins?)/i, fmt: (m) => `${m[1]} GC + ${m[2]} SC` },
  { field: 'welcome_bonus', re: /(\d[\d,.]{1,12})\s*(?:SC|sweeps?\s*coins?)/i, fmt: (m) => `${m[1]} SC`, need: /bonus|welcome|signup|sign-up|no purchase/i },
  { field: 'min_redemption', re: /(?:minimum|min\.?)\s*(?:redemption|redemptions|withdrawal|payout)?[^.\n]{0,40}?(\d[\d,.]{1,8})\s*(?:SC|sweeps?\s*coins?|\$)/i, fmt: (m) => `${m[1]} SC` },
  { field: 'payout_speed', re: /(?:(?:up\s*to|within|processed\s*in|takes?|arrives?|paid\s*out\s*in|redemption[^.\n]{0,30}?(?:takes?|processed|within)|payout[^.\n]{0,20}?within))\s*(\d+(?:\.\d+)?)\s*(business\s*days?|days?|hours?|minutes?)/i, fmt: (m) => `${m[1]} ${m[2]}` },
  { field: 'method', re: /\b(skrill|paypal|venmo|trustly|instadebit|ACH(?:\s*\/?\s*direct\s*(?:bank|deposit))?|direct\s*bank(?:\s*transfer|deposit)|prepaid\s*visa|gift\s*card|sweepstake[s]?\s*prize\s*check|check\s*by\s*mail|USDC|bitcoin|crypto)/i, fmt: (m) => m[1] },
];

/** Which fields need the brand name nearby to count. */
const NEEDS_BRAND = new Set(['welcome_bonus', 'payout_speed']);

function extract(url, text) {
  const facts = [];
  const sents = sentences(text);
  const host = new URL(url).hostname.replace(/^www\./, '');
  const isOperator = cfg.entry ? host.includes(new URL(cfg.entry).hostname.replace(/^www\./, '').split('.')[0]) : false;
  // A page whose header names the brand (single-brand review) is brand-scoped.
  const brandScoped = isOperator || brandToken.test(text.slice(0, 800));
  for (const s of sents) {
    for (const p of PATTERNS) {
      if (p.need && !p.need.test(s)) continue;
      // Third-party pages often review several brands at once — require the
      // brand name in the sentence unless we are on the operator's own domain.
      // Nav/fee-table noise from competitor sites: methods and speeds must
      // name the brand in their own sentence; bonus/minimum boxes may rely on
      // the page being brand-scoped.
      const needsName = p.field === 'method' || p.field === 'payout_speed';
      if (!brandToken.test(s) && (needsName || !brandScoped)) continue;
      const m = s.match(p.re);
      if (!m) continue;
      const value = p.fmt(m);
      if (facts.some((f) => f.field === p.field && f.value === value)) continue;
      facts.push({ field: p.field, value, quote: s.slice(0, 300), source: host, url, fetchedAt: new Date().toISOString(), viaOperatorDomain: isOperator });
      if (facts.length > 120) return facts;
    }
  }
  return facts;
}

const urls = competitorUrls();
const facts = [];
for (const u of urls) {
  const text = await fetchText(u);
  if (!text) { console.log(`  ! fetch failed: ${u}`); continue; }
  const got = extract(u, text);
  console.log(`  ${new URL(u).hostname.replace(/^www\./, '')}: ${got.length} fact(s)`);
  facts.push(...got);
  await new Promise((r) => setTimeout(r, 1500));
}

const db = { slug, brandName, scannedAt: new Date().toISOString(), sources: urls, facts };
writeFileSync(join(OUT, `${slug}.json`), JSON.stringify(db, null, 2));

const byField = {};
for (const f of facts) (byField[f.field] ??= []).push(f);
const lines = [`# ${brandName} — competitor & operator facts`, '', `Scanned ${db.scannedAt} · ${urls.length} source(s) · ${facts.length} fact(s).`, ''];
for (const [field, list] of Object.entries(byField)) {
  lines.push(`## ${field}`);
  for (const f of list.slice(0, 8)) lines.push(`- **${f.value}** — ${f.source} ([source](${f.url})): “${f.quote.slice(0, 200)}”`);
  lines.push('');
}
writeFileSync(join(OUT, `${slug}.md`), lines.join('\n') + '\n');
console.log(`${slug}: ${facts.length} facts across ${Object.keys(byField).length} fields → evidence/competitors/${slug}.md`);
