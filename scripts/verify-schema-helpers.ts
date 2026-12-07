/**
 * Focused unit checks for audit P1 schema helpers (Legislation, FAQPage null-on-empty).
 * Run: npx tsx scripts/verify-schema-helpers.ts
 */
import assert from 'node:assert/strict';
import { faqPageNode, legislationNode } from '../src/lib/schema';

const PAGE = 'https://sweepstakeswiz.com/news/california-ab831-sweepstakes-ban/';

// --- FAQPage null-on-empty ---
assert.equal(faqPageNode(PAGE, null), null, 'null faqs → null');
assert.equal(faqPageNode(PAGE, undefined), null, 'undefined faqs → null');
assert.equal(faqPageNode(PAGE, []), null, 'empty faqs → null');

const faq = faqPageNode(PAGE, [{ q: 'When?', a: 'January 1, 2026.' }]);
assert.ok(faq, 'non-empty faqs → node');
assert.equal(faq!['@type'], 'FAQPage');
assert.equal(faq!['@id'], `${PAGE}#faq`);
const main = faq!.mainEntity as unknown[];
assert.equal(main.length, 1);
assert.notEqual(main.length, 0, 'must never emit empty mainEntity');

// --- Legislation node ---
const leg = legislationNode({
  pageUrl: PAGE,
  fragmentId: 'ab831',
  name: 'California Assembly Bill 831',
  alternateName: 'AB-831',
  legislationDate: '2025-10-11',
  legislationDateOfApplicability: '2026-01-01',
  legalForce: 'InForce',
  jurisdictionName: 'California',
  url: 'https://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=202520260AB831',
});

assert.equal(leg['@type'], 'Legislation');
assert.equal(leg['@id'], `${PAGE}#ab831`);
assert.equal(leg.alternateName, 'AB-831');
assert.equal(leg.legislationDate, '2025-10-11');
assert.equal(leg.legislationDateOfApplicability, '2026-01-01');
assert.equal(leg.legislationLegalForce, 'https://schema.org/InForce');
assert.equal((leg.legislationJurisdiction as { name: string }).name, 'California');
assert.ok(!('sameAs' in ((leg.legislationJurisdiction as object) || {})), 'no invented Wikidata');
assert.ok(!('hasCredential' in leg), 'no invented credentials');

const pending = legislationNode({
  pageUrl: 'https://sweepstakeswiz.com/states/texas/',
  fragmentId: 'hb-189',
  name: 'Texas HB 189',
  alternateName: 'HB 189',
  legislationDate: '2025-03-01',
  legalForce: 'NotInForce',
  jurisdictionName: 'Texas',
});
assert.equal(pending.legislationLegalForce, 'https://schema.org/NotInForce');
assert.ok(!('legislationDateOfApplicability' in pending), 'omit optional when unset');

// --- Legal status badge (grounded date, idempotent) ---
import { SITE_LEGAL_STATUS_VERIFIED_ON } from '../src/data/geo';
import { injectLegalStatusBadge } from '../src/lib/legalStatusBadge';

assert.equal(SITE_LEGAL_STATUS_VERIFIED_ON, '2026-07-09', 'badge date must match geo verification note');
const sample = `<body><div class="restricted-box" id="restricted"><div class="rh">x</div></div></body>`;
const badged = injectLegalStatusBadge(sample);
assert.match(badged, /Legal status last verified/);
assert.match(badged, new RegExp(`datetime="${SITE_LEGAL_STATUS_VERIFIED_ON}"`));
assert.equal(injectLegalStatusBadge(badged), badged, 'badge inject is idempotent');

// Chrome-light reviews: prefer verdict-box over dumping the badge at <body>
const light = `<body><nav>n</nav><main><div class="verdict-box"><div class="vtext">v</div></div></main></body>`;
const lightBadged = injectLegalStatusBadge(light);
assert.ok(
  lightBadged.indexOf('sc-legal-verified') < lightBadged.indexOf('class="verdict-box"'),
  'badge should sit immediately before verdict-box',
);
assert.ok(
  !/^<body[^>]*>\s*<!--sc-legal-verified-->/.test(lightBadged),
  'must not fall back to body-start when verdict-box exists',
);

// --- NCPG link on trust ribbon ---
import { complianceRibbonMarkup } from '../src/lib/pageChrome';
const ribbon = complianceRibbonMarkup();
assert.match(ribbon, /https:\/\/www\.ncpgambling\.org\//);
assert.match(ribbon, /1-800-GAMBLER/);

// --- JSON-LD serializer + logo PNG fallback ---
import { serializeJsonLd } from '../src/lib/schema';
import { pngDimensions } from '../src/lib/pngDimensions';

const serialized = serializeJsonLd({
  '@context': 'https://schema.org',
  name: 'a < b and </script> probe',
});
assert.equal(serialized.includes('<'), false, 'serializeJsonLd must escape <');
assert.match(serialized, /\\u003c/);
assert.doesNotMatch(serialized, /<\/script>/i);

const logoDims = pngDimensions('/sweepstakeslogo/sweepstakeswiz.png');
assert.ok(logoDims, 'logo PNG must resolve via public/ or repo-root fallback');
assert.equal(typeof logoDims.width, 'number');
assert.equal(typeof logoDims.height, 'number');
assert.ok(logoDims.width > 0 && logoDims.height > 0);

// --- Foundation entities, always-on Person, breadcrumb last item ---
import {
  organizationNode,
  webSiteNode,
  breadcrumbNode,
  buildPageGraph,
  ORG_ID,
  AUTHOR_ID,
} from '../src/lib/schema';

const org = organizationNode();
assert.equal(org['@type'], 'OnlineBusiness');
assert.equal(org['@id'], ORG_ID);
assert.ok(Array.isArray(org.alternateName));
assert.ok((org.alternateName as string[]).includes('SweepstakesWiz'));
assert.ok((org.alternateName as string[]).includes('sweepstakeswiz.com'));
assert.equal(org.actionableFeedbackPolicy, 'https://sweepstakeswiz.com/contact/');
assert.ok(!('founder' in org), 'founder is not stated on-page');
assert.match(String(org.description), /not a casino/i);
const logo = org.logo as { width: number; height: number; url: string };
assert.equal(typeof logo.width, 'number');
assert.equal(typeof logo.height, 'number');
assert.ok(logo.width > 0 && logo.height > 0);

const site = webSiteNode();
assert.equal(site.alternateName, 'SweepstakesWiz');
assert.ok(!('potentialAction' in site));

const crumbs = breadcrumbNode('https://sweepstakeswiz.com/reviews/mcluck/', [
  { name: 'Home', path: '/' },
  { name: 'Reviews', path: '/reviews/' },
  { name: 'McLuck Review', path: '/reviews/mcluck/' },
]);
const items = crumbs.itemListElement as Array<{ item?: string; name: string; position: number }>;
assert.equal(items.length, 3);
assert.equal(items[0].item, 'https://sweepstakeswiz.com/');
assert.equal(items[1].item, 'https://sweepstakeswiz.com/reviews/');
assert.ok(!('item' in items[2]), 'last breadcrumb omits item URL');

const graph = buildPageGraph({
  url: 'https://sweepstakeswiz.com/guides/example/',
  title: 'Example',
  description: 'Desc',
});
const nodes = graph['@graph'] as Array<{ '@id'?: string; '@type'?: string }>;
assert.ok(nodes.some((n) => n['@id'] === AUTHOR_ID && n['@type'] === 'Person'));
assert.equal(nodes.filter((n) => n['@id'] === AUTHOR_ID).length, 1, 'Person must not duplicate');

// --- Wikidata Place map ---
import {
  ALL_US_STATE_CODES,
  STATE_WIKIDATA,
  stateWikidataIri,
  assertTrackerWikidata,
} from '../src/data/usStates';

assert.equal(Object.keys(STATE_WIKIDATA).length, 51);
for (const code of ALL_US_STATE_CODES) {
  assert.match(STATE_WIKIDATA[code], /^Q\d+$/, `${code} must have a Wikidata Q-id`);
}
assert.equal(STATE_WIKIDATA.CA, 'Q99');
assert.equal(STATE_WIKIDATA.NY, 'Q1384');
assert.equal(STATE_WIKIDATA.TX, 'Q1439');
assert.equal(STATE_WIKIDATA.DC, 'Q61');
assert.equal(stateWikidataIri('CA'), 'https://www.wikidata.org/wiki/Q99');
assertTrackerWikidata('CA', null);
assertTrackerWikidata('CA', 'Q99');
assert.throws(() => assertTrackerWikidata('CA', 'Q1'), /wikidata/i);

// --- Editorial /100 score parser ---
import { parseEditorialScore } from '../src/lib/schema';

assert.equal(
  parseEditorialScore('<div class="v-score"><span class="num">88</span><span class="den">/100</span></div>'),
  88,
);
assert.equal(
  parseEditorialScore('<div class="vb-num"><span class="big">72</span><span class="den">/100</span></div>'),
  72,
);
assert.equal(
  parseEditorialScore('<div class="sbar-val">96/100</div>'),
  null,
  'criterion bars are not the overall score',
);
assert.equal(parseEditorialScore('<p>No score</p>'), null);

// --- Gated AggregateRating hook ---
import { aggregateRatingNode, attachBrandAggregateRating } from '../src/lib/brandAggregateRating';
import { brandEntityId } from '../src/data/brandEntities';

assert.equal(aggregateRatingNode(4.2, 3), null);
assert.deepEqual(aggregateRatingNode(4.2, 10), {
  '@type': 'AggregateRating',
  ratingValue: 4.2,
  bestRating: 5,
  worstRating: 1,
  ratingCount: 10,
});

const brandId = brandEntityId('mcluck');
const g = { '@graph': [{ '@type': 'Organization', '@id': brandId, name: 'McLuck' }] };
attachBrandAggregateRating(g, 'mcluck');
assert.ok(!('aggregateRating' in (g['@graph'][0] as object)), 'empty aggregates → no AggregateRating');

// --- Static page type inference + one-graph consolidator ---
import { inferStaticPageType } from '../src/lib/schema';
import { decorateChrome } from '../src/lib/pageChrome';

assert.deepEqual(inferStaticPageType('https://sweepstakeswiz.com/'), {
  pageType: 'CollectionPage',
  mainEntityId: 'https://sweepstakeswiz.com/#toplist',
});
assert.deepEqual(inferStaticPageType('https://sweepstakeswiz.com/reviews/mcluck/'), {
  pageType: 'ItemPage',
  mainEntityId: 'https://sweepstakeswiz.com/reviews/mcluck/#review',
});
assert.deepEqual(inferStaticPageType('https://sweepstakeswiz.com/about/'), {
  pageType: 'AboutPage',
  mainEntityId: ORG_ID,
});
assert.deepEqual(inferStaticPageType('https://sweepstakeswiz.com/contact/'), {
  pageType: 'ContactPage',
});
assert.deepEqual(inferStaticPageType('https://sweepstakeswiz.com/author/ilija-milosevic/'), {
  pageType: 'ProfilePage',
  mainEntityId: AUTHOR_ID,
});

const reviewHtml = `<!doctype html><html><head>
<link rel="canonical" href="https://sweepstakeswiz.com/reviews/mcluck/">
<title>McLuck Review</title>
<meta name="description" content="McLuck review">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Review","@id":"https://sweepstakeswiz.com/reviews/mcluck/#review","author":{"@id":"https://sweepstakeswiz.com/author/ilija-milosevic/#person"},"publisher":{"@id":"https://sweepstakeswiz.com/#organization"},"reviewRating":{"@type":"Rating","ratingValue":"4.5","bestRating":"5","worstRating":"1"},"itemReviewed":{"@id":"https://sweepstakeswiz.com/reviews/mcluck/#brand"}},{"@type":"Organization","@id":"https://sweepstakeswiz.com/reviews/mcluck/#brand","name":"McLuck","url":"https://www.mcluck.com/"}]}</script>
</head><body>
<div class="v-score"><span class="num">88</span><span class="den">/100</span></div>
</body></html>`;

const out = decorateChrome(reviewHtml);
const blocks = [...out.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
assert.equal(blocks.length, 1, 'exactly one JSON-LD script after decorateChrome');
const parsed = JSON.parse(blocks[0][1]) as { '@context'?: string; '@graph': Array<Record<string, unknown>> };
assert.equal(parsed['@context'], 'https://schema.org');
const types = parsed['@graph'].map((n) => n['@type']);
assert.ok(types.includes('OnlineBusiness'));
assert.ok(types.includes('WebSite'));
assert.ok(types.includes('Person'));
assert.ok(types.includes('ItemPage'));
assert.ok(types.includes('Review'));
const review = parsed['@graph'].find((n) => n['@type'] === 'Review') as {
  reviewRating: { ratingValue: number; bestRating: number; worstRating: number };
};
assert.equal(review.reviewRating.ratingValue, 88);
assert.equal(review.reviewRating.bestRating, 100);
assert.equal(review.reviewRating.worstRating, 0);
assert.equal(parsed['@graph'].filter((n) => n['@type'] === 'Person').length, 1);
assert.ok(!JSON.stringify(parsed).includes('gemified'), 'no tracker hosts');
assert.ok(!parsed['@graph'].some((n) => 'aggregateRating' in n));

const again = decorateChrome(out);
assert.equal(
  [...again.matchAll(/<script type="application\/ld\+json">/g)].length,
  1,
  'consolidator is idempotent',
);

console.log('verify-schema-helpers: OK');
