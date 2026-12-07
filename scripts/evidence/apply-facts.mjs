/**
 * Render the per-brand fact database as a comparison block and inject it into
 * the review. Sources: competitor scans, the player-reported dossier (median),
 * and our own measured row when one exists.
 *
 *   npm run evidence:facts-apply -- --slug crown-coins [--dry-run]
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const get = (k) => { const i = args.indexOf(`--${k}`); return i === -1 ? null : args[i + 1]; };
const slug = get('slug');
const dry = args.includes('--dry-run');
if (!slug) { console.error('Usage: npm run evidence:facts-apply -- --slug <brand> [--dry-run]'); process.exit(1); }

const ROOT = process.cwd();
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Competitor first-person language ("Our test ✓ 2 business days") must not read
// as ours. Rewrap their voice before it enters our body copy.
const theirVoice = (s) => s
  .replace(/our test/gi, 'their test')
  .replace(/our hands-on tests?/gi, 'their tests')
  .replace(/we tested/gi, 'they tested')
  .replace(/we verified/gi, 'they verified');

const factsPath = join(ROOT, 'evidence', 'competitors', `${slug}.json`);
const repPath = join(ROOT, 'evidence', 'reported', `${slug}.json`);
if (!existsSync(factsPath)) { console.error(`No facts — run evidence:scan -- --slug ${slug}`); process.exit(1); }
const db = JSON.parse(readFileSync(factsPath, 'utf8'));
const rep = existsSync(repPath) ? JSON.parse(readFileSync(repPath, 'utf8')) : null;

// Our own row, if the testing CSV has one.
let ours = null;
const csvPath = join(ROOT, 'evidence', 'testing-results.csv');
if (existsSync(csvPath)) {
  const line = readFileSync(csvPath, 'utf8').split('\n').find((l) => l.startsWith(`${slug},`));
  if (line) {
    const cols = line.split(',');
    ours = {
      welcome_credited: cols[4], min_redemption: cols[6], redemption_method: cols[7],
      hours_to_payout: cols[11], date: cols[1],
    };
  }
}

const FIELD_LABELS = {
  welcome_bonus: 'Welcome bonus (as reported)',
  min_redemption: 'Minimum redemption',
  payout_speed: 'Payout speed claims',
  method: 'Redemption methods seen',
};
const rowFor = (field) => {
  const list = db.facts.filter((f) => f.field === field).slice(0, 4);
  if (!list.length) return '';
  const cells = list.map((f) => `<li><a href="${esc(f.url)}" rel="nofollow noopener" target="_blank">${esc(f.source)}</a>: ${esc(f.value)}${f.quote ? ` <span class="cf-q">&ldquo;${esc(theirVoice(f.quote).slice(0, 110))}…&rdquo;</span>` : ''}</li>`).join('');
  return `<tr><th scope="row">${FIELD_LABELS[field]}</th><td><ul>${cells}</ul></td></tr>`;
};

const ourRow = ours && (ours.min_redemption || ours.redemption_method)
  ? `<tr class="cf-ours"><th scope="row">Our own run (${esc(ours.date)})</th><td><ul>
      ${ours.min_redemption ? `<li>Cashier-enforced minimum: <strong>${esc(ours.min_redemption)}</strong></li>` : ''}
      ${ours.redemption_method ? `<li>Methods listed in cashier: ${esc(ours.redemption_method)}</li>` : ''}
      ${ours.hours_to_payout ? `<li>Measured payout: ${esc(ours.hours_to_payout)} h</li>` : ''}
     </ul></td></tr>`
  : '';

const playersRow = rep?.reportedHoursToPayout?.n
  ? `<tr class="cf-players"><th scope="row">What players report</th><td>Median reported redemption wait: <strong>${esc(rep.reportedHoursToPayout.median)} h</strong> across ${esc(rep.reportedHoursToPayout.n)} dated reports (<a href="/reviews/${esc(slug)}/#what-players-report">sources below</a>).</td></tr>`
  : '';

const sources = db.sources.map((u) => `<a href="${esc(u)}" rel="nofollow noopener" target="_blank">${esc(new URL(u).hostname.replace(/^www\./, ''))}</a>`).join(' · ');

const block = `<!-- facts:start -->
<section id="data-at-a-glance">
  <h2>&#128202; ${esc(db.brandName)} at a glance — cross-checked sources</h2>
  <p>Compiled ${esc(db.scannedAt.slice(0, 10))} from ${db.sources.length} public source(s): ${sources}. Each value links to where it was found; where sources disagree, that is the point — verify on the operator's own site before you play.</p>
  <div class="facts-table" style="overflow-x:auto;">
  <table style="width:100%;border-collapse:collapse;font-size:.9rem;">
    <tbody>
      ${['welcome_bonus', 'min_redemption', 'payout_speed', 'method'].map(rowFor).filter(Boolean).join('\n      ')}
      ${playersRow}
      ${ourRow}
    </tbody>
  </table>
  </div>
</section>
<!-- facts:end -->
`;

const reviewPath = join(ROOT, 'reviews', `${slug}.html`);
if (!existsSync(reviewPath)) { console.error(`Missing ${reviewPath}`); process.exit(1); }
let html = readFileSync(reviewPath, 'utf8');
if (html.includes('<!-- facts:start -->')) {
  html = html.replace(/<!-- facts:start -->[\s\S]*?<!-- facts:end -->\n?/, block);
} else {
  let anchor = html.indexOf('<!-- reported:start -->');
  if (anchor === -1) anchor = html.indexOf('<h2 id="faq"');
  if (anchor === -1) { console.error('No anchor (reported block or FAQ) to insert before.'); process.exit(3); }
  html = html.slice(0, anchor) + block + html.slice(anchor);
}
if (!dry) { const { writeFileSync } = await import('node:fs'); writeFileSync(reviewPath, html); }
console.log(`${dry ? '[dry-run] ' : ''}facts block written for ${slug} (${db.facts.length} facts, ${db.sources.length} sources)`);
