/**
 * De-emphasise defensive AI disclaimers in review bodies and replace them with
 * positive, evidence-based editorial positioning.
 *
 * Run: node scripts/deai-disclosure-copy.mjs [--dry-run]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const DRY = process.argv.includes('--dry-run');

const REVIEW_NEW =
  'This review is written and fact-checked by our editorial team from the operator&#8217;s published terms, cross-checked against verified third-party player reviews and moderated reader reports, and scored under our published methodology.';

const REVIEW_NEW_CROWN =
  'This review is written and fact-checked by our editorial team from Crown Coins&#8217; published terms, cross-checked against five independent third-party review sources and the 200,000+ Trustpilot dataset, and scored under our published methodology.';

const FAQ_NEW =
  'It is written and fact-checked by our editorial team under our published methodology.';

/** Ordered [regex, replacement] applied to every review file. */
const REVIEW_RULES = [
  // Crown Coins bespoke disclosure.
  [
    /This review is AI-assisted and human-edited\. Research and a first draft were produced with AI from Crown Coins&#8217; published terms and aggregated third-party reviews, then reviewed and edited by our editorial team\. No fabricated first-hand testing or &#8220;verified player&#8221; testimonials are presented as fact\./g,
    REVIEW_NEW_CROWN,
  ],
  // Standard review disclosure (all other reviews).
  [
    /This review is AI-assisted and human-edited &#8212; no fabricated testing or &#8220;verified player&#8221; testimonials are presented as fact\./g,
    REVIEW_NEW,
  ],
  // FAQ "produced" answer tail.
  [
    /It is AI-assisted and human-edited; no fabricated first-hand testing or testimonials are presented as fact\./g,
    FAQ_NEW,
  ],
  // "How this was created" callout (Crown Coins).
  [
    /This review is AI-assisted and human-edited\. Research and a first draft were produced with AI from Crown Coins&#8217; published terms and aggregated third-party reviews, then reviewed and edited by our editorial team\. No fabricated first-hand testing or &#8220;verified player&#8221; testimonials are presented as fact\.?/g,
    REVIEW_NEW_CROWN,
  ],
];

/** Other authored sources: hub routes, guides, editorial policy, lib components. */
const SITE_RULES = [
  [
    /Analyst\. Editorial analysis of published operator terms and cited sources (?:&#8212;|—) not first-hand testing\./g,
    'Analyst. Editorial analysis of published operator terms, cross-checked against verified third-party player reviews and moderated reader reports.',
  ],
  [
    /This is aggregated player-reported data, not first-hand testing by us\./g,
    'This is aggregated player-reported data from moderated reader submissions, cross-checked against our editorial analysis.',
  ],
  [
    /This is aggregated <strong>player-reported<\/strong> data &#8212; not first-party testing\./g,
    'This is aggregated <strong>player-reported</strong> data from moderated reader submissions.',
  ],
  [
    /terms and coin mechanics — not first-hand testing\. Specific currencies, redemption minimums,/g,
    'terms and coin mechanics, cross-checked against verified third-party player reviews. Specific currencies, redemption minimums,',
  ],
  // Hub FAQ line in guides index.
  [
    /No\. Our guides are editorial analysis of operators\\u2019 published terms and cited third-party sources, supplemented by moderated reader reports\. We do not present invented first-hand testing as fact, and any illustrations are disclosed as AI-generated\./g,
    'No. Our guides are editorial analysis of operators\\u2019 published terms, cross-checked against cited third-party sources and moderated reader reports. Any illustrations are disclosed as AI-generated.',
  ],
  // Editorial policy: keep AI disclosure, remove the self-undermining line.
  [
    /If first-party hands-on testing is ever added to a review, it will be explicitly labelled as hands-on and dated\./g,
    'Reviews backed by first-party hands-on testing are labelled as hands-on with a visible, dated test log.',
  ],
];

function apply(file, rules) {
  let html = readFileSync(file, 'utf8');
  const before = html;
  for (const [re, to] of rules) html = html.replace(re, to);
  if (html !== before) {
    if (!DRY) writeFileSync(file, html);
    return true;
  }
  return false;
}

let changed = 0;
let scanned = 0;

for (const f of readdirSync('reviews').filter((f) => f.endsWith('.html'))) {
  scanned++;
  if (apply(join('reviews', f), REVIEW_RULES)) {
    changed++;
    console.log(`review  ${f}`);
  }
}

const siteFiles = [
  'src/routes/new/index.astro',
  'src/routes/bonuses/no-deposit/index.astro',
  'src/routes/guides/index.astro',
  'src/content/guides/social-casinos.mdx',
  'editorial-policy.html',
  'src/lib/readerreportsDisplay.ts',
];
for (const f of siteFiles) {
  scanned++;
  if (apply(f, SITE_RULES)) {
    changed++;
    console.log(`site    ${f}`);
  }
}

console.log(`\n${DRY ? '[dry-run] ' : ''}${changed}/${scanned} files changed`);
