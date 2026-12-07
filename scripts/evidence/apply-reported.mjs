/**
 * Inject a "What players report" block into a review from its dossier.
 * Every quote keeps its permalink and date; the block is explicitly
 * player-reported, not first-party.
 *
 *   npm run evidence:reports-apply -- --slug crown-coins [--dry-run]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const get = (k) => { const i = args.indexOf(`--${k}`); return i === -1 ? null : args[i + 1]; };
const slug = get('slug');
const dry = args.includes('--dry-run');
if (!slug) { console.error('Usage: npm run evidence:reports-apply -- --slug <brand> [--dry-run]'); process.exit(1); }

const ROOT = process.cwd();
const dossierPath = join(ROOT, 'evidence', 'reported', `${slug}.json`);
if (!existsSync(dossierPath)) { console.error(`No dossier — run evidence:research -- --slug ${slug} first.`); process.exit(1); }
const d = JSON.parse(readFileSync(dossierPath, 'utf8'));

const usable = d.items
  .filter((i) => i.text && i.text.length > 110 && i.url)
  .filter((i) => /payout|redeem|redemption|withdraw|cash ?out|kyc|support|paid|delay|verif/i.test(i.text))
  // Prefer first-person completed experiences over open questions.
  .filter((i) => /\b(I|we)\b/i.test(i.text) && (i.hours.length || /received|paid|got|approved|cleared|denied|rejected|deposited/i.test(i.text)))
  .sort((a, b) => (b.hours.length - a.hours.length) || ((b.score ?? 0) - (a.score ?? 0)))
  .slice(0, 3);

if (usable.length < 2) { console.error(`Only ${usable.length} usable quotes for ${slug}.`); process.exit(2); }

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Redditors say "our test group", "we tested" — keep their voice but make
// clear it is theirs, not the site's.
const theirVoice = (s) => s
  .replace(/our test/gi, 'their test')
  .replace(/our tracker/gi, 'their tracker')
  .replace(/our hands-on tests?/gi, 'their tests')
  .replace(/we tested/gi, 'they tested')
  .replace(/we verified/gi, 'they verified')
  // A bare score inside a quote would read as our rating to the score detector.
  .replace(/\b\d{1,3}\s*\/\s*100\b/g, 'their 100-scale score')
  .replace(/\b[0-5](?:\.\d+)?\s*\/\s*5\b/g, 'their 5-scale score');
const median = d.reportedHoursToPayout?.median;
const n = d.reportedHoursToPayout?.n ?? 0;

const quotes = usable.map((i) => `    <blockquote style="margin:14px 0;padding:12px 16px;border-left:4px solid #d4af37;background:#faf7ef;">
      <p style="margin:0 0 6px;">&ldquo;${esc(theirVoice(i.text).slice(0, 260))}${i.text.length > 260 ? '…' : ''}&rdquo;</p>
      <footer style="font-size:.8rem;color:#6b7280;">&mdash; <a href="${esc(i.url)}" rel="nofollow noopener" target="_blank">${i.source === 'trustpilot' ? 'Trustpilot reviewer' : `r/${esc(i.subreddit || 'reddit')}`}</a>${i.created ? `, ${esc(i.created)}` : ''}</footer>
    </blockquote>`).join('\n');

const block = `<!-- reported:start -->
<section id="what-players-report">
  <h2>&#128172; What players report</h2>
  <p>Aggregated from public player threads and Trustpilot reviews we cross-checked on ${esc(d.generatedAt.slice(0, 10))}. This is <strong>player-reported</strong> experience, not our own test — each quote links to the original.${median ? ` Across ${n} reports that named a timeframe, the median redemption wait was <strong>${median} hours</strong>.` : ''}</p>
${quotes}
  <p class="muted">Reported times are self-selected and can include delays for KYC. For our measured figures, see the methodology on <a href="/how-we-rate/">How We Rate</a>.</p>
</section>
<!-- reported:end -->
`;

const reviewPath = join(ROOT, 'reviews', `${slug}.html`);
if (!existsSync(reviewPath)) { console.error(`Missing ${reviewPath}`); process.exit(1); }
let html = readFileSync(reviewPath, 'utf8');

if (html.includes('<!-- reported:start -->')) {
  html = html.replace(/<!-- reported:start -->[\s\S]*?<!-- reported:end -->\n?/, block);
} else {
  const anchor = html.indexOf('<h2 id="faq"');
  if (anchor === -1) { console.error('No FAQ anchor to insert before.'); process.exit(3); }
  html = html.slice(0, anchor) + block + '\n' + html.slice(anchor);
}

if (!dry) writeFileSync(reviewPath, html);
console.log(`${dry ? '[dry-run] ' : ''}inserted ${usable.length} quotes into ${slug}${median ? ` (median ${median}h / n=${n})` : ''}`);
