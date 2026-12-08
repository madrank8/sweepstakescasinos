/**
 * Player-report research: harvest real, attributable first-hand anecdotes from
 * Reddit (via the PullPush mirror) and Trustpilot (via the Jina reader proxy,
 * because both block direct fetches) into a dated dossier per brand.
 *
 * This is NOT our own testing — every item keeps its permalink and date, and
 * page copy must say "player-reported".
 *
 *   npm run evidence:research -- --slug crown-coins
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brandConfig } from './lib.mjs';

const args = process.argv.slice(2);
const get = (k) => { const i = args.indexOf(`--${k}`); return i === -1 ? null : args[i + 1]; };
const slug = get('slug');
if (!slug) { console.error('Usage: npm run evidence:research -- --slug <brand>'); process.exit(1); }

const ROOT = process.cwd();
const OUT = join(ROOT, 'evidence', 'reported');
mkdirSync(OUT, { recursive: true });

const cfg = brandConfig(slug);
const brandName = cfg.brandName || slug.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const domain = (cfg.entry || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '');
const brandToken = brandName.split(' ')[0];

const DURATION = /(\d+(?:\.\d+)?)\s*(minute|hour|day|business day|week)s?/gi;
const toHours = (text) => [...text.matchAll(DURATION)].map(([, n, u]) => {
  const unit = u.toLowerCase();
  const mult = unit.startsWith('minute') ? 1 / 60 : unit.startsWith('hour') ? 1 : unit.startsWith('week') ? 168 : 24;
  return +(parseFloat(n) * mult).toFixed(1);
});
const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null);
const clean = (s = '') => s.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

const QUERIES = [`${brandName} redemption`, `${brandName} payout`, `${brandName} withdraw`, `${brandName} kyc`, `${brandName} legit`, `${brandName} support`, `${brandName} cashout`];

async function pullpush(kind) {
  const items = [];
  const seen = new Set();
  for (const q of QUERIES) {
    const url = `https://api.pullpush.io/reddit/search/${kind}/?q=${encodeURIComponent(`"${brandName}"`)}&size=50`;
    let j = null;
    for (let attempt = 0; attempt < 3 && !j; attempt++) {
      const res = await fetch(url).catch(() => null);
      if (res?.ok) j = await res.json().catch(() => null);
      if (!j) await new Promise((r) => setTimeout(r, 8000 * (attempt + 1)));
    }
    if (!j) { console.log(`  ! pullpush ${kind} failed for "${q}"`); continue; }
    for (const d of j?.data || []) {
      if (!d?.id || seen.has(d.id)) continue;
      const text = clean(d.selftext || d.body || '');
      if (!new RegExp(brandToken, 'i').test(`${d.title || ''} ${text}`)) continue;
      // Drop pure referral-code posts unless they carry experience detail.
      const signal = /payout|redeem|redemption|withdraw|cash ?out|kyc|support|paid|legit|scam|delay|ban|closed|verif/i;
      if (!signal.test(`${d.title || ''} ${text}`)) continue;
      seen.add(d.id);
      items.push({
        source: kind === 'comment' ? 'reddit-comment' : 'reddit-post',
        subreddit: d.subreddit,
        title: clean(d.title || `comment by u/${d.author}`),
        created: new Date((d.created_utc || 0) * 1000).toISOString().slice(0, 10),
        url: `https://www.reddit.com${d.permalink || `/comments/${d.link_id?.replace('t3_', '')}/`}`,
        score: d.score ?? 0,
        text: text.slice(0, 1000),
        hours: toHours(text),
      });
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
  return items;
}

async function trustpilot() {
  if (!domain) return [];
  const res = await fetch(`https://r.jina.ai/https://www.trustpilot.com/review/${domain}`, { headers: { accept: 'text/plain' } }).catch(() => null);
  if (!res?.ok) return [];
  const md = await res.text();
  // Reader output is markdown; review bodies sit as paragraph lines after dates.
  const items = [];
  const lines = md.split('\n').map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length < 60) continue;
    if (!/payout|redeem|redemption|withdraw|cash ?out|kyc|support|paid|days?|hours?/i.test(line)) continue;
    items.push({
      source: 'trustpilot', subreddit: null, title: 'Trustpilot review',
      created: '', url: `https://www.trustpilot.com/review/${domain}`,
      score: null, text: clean(line).slice(0, 1000), hours: toHours(line),
    });
    if (items.length >= 25) break;
  }
  return items;
}

const all = [...(await pullpush('submission')), ...(await pullpush('comment')), ...(await trustpilot())];
const hours = all.flatMap((i) => i.hours).filter((h) => h > 0 && h < 24 * 60);

const dossier = {
  slug, brandName, domain, generatedAt: new Date().toISOString(),
  counts: {
    reddit: all.filter((i) => i.source.startsWith('reddit')).length,
    trustpilot: all.filter((i) => i.source === 'trustpilot').length,
  },
  reportedHoursToPayout: { median: median(hours), n: hours.length, values: hours.slice(0, 80) },
  items: all.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 80),
};

writeFileSync(join(OUT, `${slug}.json`), JSON.stringify(dossier, null, 2));
const lines = [
  `# ${brandName} — player-reported dossier`, '',
  `Generated ${dossier.generatedAt}. Reddit ${dossier.counts.reddit} · Trustpilot ${dossier.counts.trustpilot}.`,
  `Reported payout times parsed: ${hours.length}${hours.length ? ` (median ${median(hours)}h)` : ''}.`, '',
  '> Attribution rule: quote these as **player-reported**, never as our own test.', '',
  '| Date | Source | Reported hours | Excerpt |', '|--|--|--|--|',
];
for (const i of dossier.items.slice(0, 50)) {
  lines.push(`| ${i.created || '—'} | [${i.source}](${i.url}) | ${i.hours.join(', ') || '—'} | ${i.text.replace(/\|/g, '/').slice(0, 180)} |`);
}
writeFileSync(join(OUT, `${slug}.md`), lines.join('\n') + '\n');
console.log(`${slug}: reddit=${dossier.counts.reddit} trustpilot=${dossier.counts.trustpilot} timed=${hours.length}${hours.length ? ` median=${median(hours)}h` : ''}`);
console.log(`dossier → evidence/reported/${slug}.md`);
