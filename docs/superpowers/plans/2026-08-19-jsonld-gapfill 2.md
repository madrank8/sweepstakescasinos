# JSON-LD Gap-Fill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the remaining content–schema gaps on Sweepstakes Wiz so every indexable URL ships one valid `@graph` through the existing `buildPageGraph()` pipeline, with /100 editorial ratings, typed trust pages, Wikidata state Places, and a gated AggregateRating hook.

**Architecture:** Keep `src/lib/schema.ts` as the single assembler. Astro pages already emit one graph via `ContentLayout.astro`. Static HTML (reviews, homepage, trust) currently gets extra Org/WebPage scripts from `pageChrome.ts`; replace those injectors with `consolidateStaticJsonLd()` that parses existing blocks, rebuilds via `buildPageGraph()`, and writes one script. Do not create `src/lib/schema/` or `SchemaGraph.astro`. Do not change shipped `@id`s.

**Tech Stack:** Astro 7, TypeScript via `tsx`, `node:assert/strict` helper scripts (`scripts/verify-schema-helpers.ts`, new `scripts/verify-schema-built.ts`), existing `buildPageGraph()`, `decorateChrome()`, `ContentLayout.astro`. No new npm dependencies.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-19-jsonld-gapfill-design.md`.
- Shipped `@id`s never change: `https://sweepstakeswiz.com/#organization`, `/#website`, `/#logo`, `/author/ilija-milosevic/#person`, `/reviews/<slug>/#brand`, `<page>#webpage`, `<page>#breadcrumb`, `<page>#review`.
- No `src/lib/schema/` folder. No `SchemaGraph.astro`. No `AggregateRating` unless `hasSchemaThreshold(slug)` is true.
- No new `sameAs` profiles. No `foundingDate`. No `Organization.founder`. No Gemified/tracker URLs in JSON-LD.
- No schema work on `/bonuses/<slug>/` gateway pages.
- `schema:verify` stays in `prebuild` and must **not** require `bestRating === 100` on source review HTML (source may still say 4.x/5). `/100` parity is enforced on **built** HTML only.
- Node `>=22.12`. Add no dependencies.
- Author routes only under `src/routes/`; never hand-edit generated `src/pages/`.
- Suggested `git commit` steps are **not authorization to commit**. Skip them unless the user explicitly asked to commit. Keep unrelated working-tree files untouched.
- Use `bd` for task tracking, not TodoWrite.

## File Structure and Responsibility Map

| File | Action | Responsibility |
|---|---|---|
| `src/lib/schema.ts` | Modify | `serializeJsonLd`, logo dims, OnlineBusiness foundation, always-on Person, breadcrumb last-item, `parseEditorialScore`, `inferStaticPageType` |
| `src/lib/pngDimensions.ts` | Modify | Fallback to repo-root path when `public/` is missing |
| `src/layouts/ContentLayout.astro` | Modify | Emit `serializeJsonLd(pageGraph)` instead of raw `JSON.stringify` |
| `src/data/usStates.ts` | Modify | `STATE_WIKIDATA` map + `stateWikidataIri()` |
| `src/routes/states/[slug].astro` | Modify | `Article.about` Place + tracker Q-id mismatch throw |
| `src/lib/readerReportsDisplay.ts` | Modify | `attachBrandAggregateRating(graph, slug)` |
| `src/lib/pageChrome.ts` | Modify | `consolidateStaticJsonLd`; remove separate Org/WebPage script injectors |
| `scripts/verify-schema-helpers.ts` | Modify | Unit asserts for every new helper |
| `scripts/verify-schema-built.ts` | Create | Post-build one-graph / parity / gate checks on `dist/` |
| `package.json` | Modify | `schema:check` script; run it in `ci` after `build` |

---

### Task 1: JSON-LD serializer + logo dimension fallback

**Files:**
- Modify: `src/lib/pngDimensions.ts`
- Modify: `src/lib/schema.ts` (add `serializeJsonLd` only in this task)
- Modify: `src/layouts/ContentLayout.astro:114`
- Test: `scripts/verify-schema-helpers.ts`

**Interfaces:**
- Consumes: existing `pngDimensions(publicPath: string)`
- Produces: `serializeJsonLd(graph: object): string` — `JSON.stringify` then replace every `<` with `\\u003c`. `pngDimensions` tries `public/<rel>` then repo-root `<rel>` before caching null.

- [ ] **Step 1: Write the failing tests**

Append to `scripts/verify-schema-helpers.ts` **before** `console.log('verify-schema-helpers: OK');`:

```ts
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
```

- [ ] **Step 2: Run tests — expect FAIL**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: FAIL with `serializeJsonLd` is not exported / is not a function.

- [ ] **Step 3: Implement**

In `src/lib/pngDimensions.ts`, replace the body of `pngDimensions` so a miss on `public/` retries the same relative path from `process.cwd()` (the file lives at `sweepstakeslogo/sweepstakeswiz.png` in the repo). Only cache `null` after **both** candidates fail. Successful reads still cache.

In `src/lib/schema.ts` add:

```ts
export function serializeJsonLd(graph: object): string {
  return JSON.stringify(graph).replace(/</g, '\\u003c');
}
```

In `src/layouts/ContentLayout.astro`, import `serializeJsonLd` from `../lib/schema` and change the script tag to:

```astro
<script type="application/ld+json" set:html={serializeJsonLd(pageGraph)} />
```

- [ ] **Step 4: Run tests — expect PASS**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: `verify-schema-helpers: OK`

- [ ] **Step 5: Commit (skip unless user asked)**

```bash
git add src/lib/pngDimensions.ts src/lib/schema.ts src/layouts/ContentLayout.astro scripts/verify-schema-helpers.ts
git commit -m "feat: escape JSON-LD script payloads and resolve logo PNG dims from repo fallback"
```

---

### Task 2: Foundation entities, always-on Person, breadcrumb last item

**Files:**
- Modify: `src/lib/schema.ts` — `organizationNode`, `webSiteNode`, `breadcrumbNode`, `buildPageGraph`
- Test: `scripts/verify-schema-helpers.ts`

**Interfaces:**
- Consumes: `serializeJsonLd`, `pngDimensions`, `SITE`, `AUTHOR_ID`, `ORG_ID`, `LOGO_ID`
- Produces: `organizationNode()` `@type` is `OnlineBusiness`, no `founder`, `alternateName` is `string[]`, `actionableFeedbackPolicy` is `${ORIGIN}/contact/`, logo width/height from `pngDimensions(SITE.logo)` (throw if null). `webSiteNode()` includes `alternateName: 'SweepstakesWiz'`. `breadcrumbNode(pageUrl, crumbs)` omits `item` on the last ListItem. `buildPageGraph()` foundation array is `[organizationNode(), webSiteNode(), authorPersonNode(), webPage]` — Person is always present, not only when referenced.

- [ ] **Step 1: Write the failing tests**

Append to `scripts/verify-schema-helpers.ts`:

```ts
import {
  organizationNode,
  webSiteNode,
  authorPersonNode,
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
```

- [ ] **Step 2: Run tests — expect FAIL**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: FAIL on `org['@type']` (`Organization` !== `OnlineBusiness`) and/or `founder`.

- [ ] **Step 3: Implement**

`organizationNode()` — apply all of these in the returned object:

- `'@type': 'OnlineBusiness'`
- `alternateName: ['SweepstakesWiz', SITE.altName, 'sweepstakeswiz.com']`
- `description: 'Sweepstakes Wiz is an independent editorial review site that ranks and reviews US sweepstakes casinos. It is not a casino, does not run sweepstakes, and does not hold player money.'`
- `actionableFeedbackPolicy: \`${ORIGIN}/contact/\``
- keep `publishingPrinciples`, `areaServed`, `contactPoint`, `sameAs: ['https://www.youtube.com/@SweepstakesWiz']`
- `knowsAbout` keeps the existing seven strings and appends `'California AB-831'` and `'New York S5935'`
- **delete** `founder`
- logo ImageObject: call `pngDimensions(SITE.logo)` at the top of `organizationNode`; if null, `throw new Error('[schema] logo PNG dimensions unresolved: ' + SITE.logo)`; use returned width/height. Keep `url: \`${ORIGIN}${SITE.logo}\`` and `@id: LOGO_ID`.

Import `pngDimensions` from `./pngDimensions`.

`webSiteNode()` — add `alternateName: 'SweepstakesWiz'`. Do not add `potentialAction`.

`breadcrumbNode()` — map crumbs with `item` only when `i < crumbs.length - 1`:

```ts
export function breadcrumbNode(pageUrl: string, crumbs: Crumb[]): Node {
  return {
    '@type': 'BreadcrumbList',
    '@id': `${pageUrl}#breadcrumb`,
    itemListElement: crumbs.map((c, i) => {
      const item: Node = {
        '@type': 'ListItem',
        position: i + 1,
        name: c.name,
      };
      if (i < crumbs.length - 1) item.item = `${ORIGIN}${c.path}`;
      return item;
    }),
  };
}
```

`buildPageGraph()` — change foundation to:

```ts
const graph: Node[] = [organizationNode(), webSiteNode(), authorPersonNode(), webPage];
```

Keep the existing auto-append loop for `AUTHOR_ID`, but because Person is already defined, it will `continue` via `defined.has(ref)` and must **not** push a second Person. Do not remove the auto-append branch (brand nodes still need it).

- [ ] **Step 4: Run tests — expect PASS**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: `verify-schema-helpers: OK`

Also run: `npx tsx scripts/verify-schema.ts`

Expected: `OK` (source HTML still valid). If this fails because `Organization.founder` was required somewhere, fix the test file — do not re-add `founder`.

- [ ] **Step 5: Commit (skip unless user asked)**

```bash
git add src/lib/schema.ts scripts/verify-schema-helpers.ts
git commit -m "feat: upgrade JSON-LD foundation to OnlineBusiness with always-on Person"
```

---

### Task 3: Wikidata Place on state articles

**Files:**
- Modify: `src/data/usStates.ts`
- Modify: `src/routes/states/[slug].astro` (the `about` array on `articleLd`, ~lines 212–216)
- Test: `scripts/verify-schema-helpers.ts`

**Interfaces:**
- Consumes: `UsStateCode`, existing `US_STATES`
- Produces: `STATE_WIKIDATA: Record<UsStateCode, string>` (values like `'Q99'`, no `Q` URL). `stateWikidataIri(code: UsStateCode): string` returns `https://www.wikidata.org/wiki/${STATE_WIKIDATA[code]}`. `assertTrackerWikidata(code, trackerId: string | null): void` throws if `trackerId` is non-null and not equal to `STATE_WIKIDATA[code]`.

- [ ] **Step 1: Write the failing tests**

```ts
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
assertTrackerWikidata('CA', null); // no-op
assertTrackerWikidata('CA', 'Q99'); // match
assert.throws(() => assertTrackerWikidata('CA', 'Q1'), /wikidata/i);
```

- [ ] **Step 2: Run tests — expect FAIL**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: FAIL — `STATE_WIKIDATA` is not exported.

- [ ] **Step 3: Implement the map**

Add to `src/data/usStates.ts` after `US_STATES`. Values are the public Wikidata Q-ids for each jurisdiction (verify CA/NY/TX/DC against the asserts above; the rest are the standard state items):

```ts
export const STATE_WIKIDATA: Record<UsStateCode, `Q${string}`> = {
  AL: 'Q173', AK: 'Q797', AZ: 'Q816', AR: 'Q1612', CA: 'Q99',
  CO: 'Q1261', CT: 'Q779', DE: 'Q1393', DC: 'Q61', FL: 'Q812',
  GA: 'Q1428', HI: 'Q782', ID: 'Q1221', IL: 'Q1204', IN: 'Q1415',
  IA: 'Q1546', KS: 'Q1558', KY: 'Q1603', LA: 'Q1588', ME: 'Q724',
  MD: 'Q1391', MA: 'Q771', MI: 'Q1166', MN: 'Q1527', MS: 'Q1494',
  MO: 'Q1581', MT: 'Q1212', NE: 'Q1553', NV: 'Q1227', NH: 'Q759',
  NJ: 'Q1408', NM: 'Q1522', NY: 'Q1384', NC: 'Q1454', ND: 'Q1207',
  OH: 'Q1397', OK: 'Q1649', OR: 'Q824', PA: 'Q1400', RI: 'Q1387',
  SC: 'Q1456', SD: 'Q1211', TN: 'Q1509', TX: 'Q1439', UT: 'Q829',
  VT: 'Q16551', VA: 'Q1370', WA: 'Q1223', WV: 'Q1371', WI: 'Q1537',
  WY: 'Q1214',
};

export function stateWikidataIri(code: UsStateCode): string {
  return `https://www.wikidata.org/wiki/${STATE_WIKIDATA[code]}`;
}

export function assertTrackerWikidata(
  code: UsStateCode,
  trackerId: string | null | undefined,
): void {
  if (!trackerId) return;
  if (trackerId !== STATE_WIKIDATA[code]) {
    throw new Error(
      `[schema] tracker wikidata_id ${trackerId} != ${STATE_WIKIDATA[code]} for ${code}`,
    );
  }
}
```

In `src/routes/states/[slug].astro`, import `stateWikidataIri, assertTrackerWikidata` from `../../data/usStates`. Immediately after `const name = stateName(code);` call `assertTrackerWikidata(code, trackerState.wikidata_id);`.

Replace the `about` array on `articleLd` with:

```ts
  about: [
    { '@type': 'Place', name, sameAs: stateWikidataIri(code) },
    { '@type': 'Thing', name: `Sweepstakes casino legality in ${name}` },
    { '@type': 'Thing', name: 'Sweepstake', sameAs: 'https://en.wikipedia.org/wiki/Sweepstake' },
    ...legislationLd.map((n) => ({ '@id': n['@id'] as string })),
  ],
```

Do not add Legislation entities beyond those already built from on-page bills.

- [ ] **Step 4: Run tests — expect PASS**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: `verify-schema-helpers: OK`

- [ ] **Step 5: Commit (skip unless user asked)**

```bash
git add src/data/usStates.ts src/routes/states/[slug].astro scripts/verify-schema-helpers.ts
git commit -m "feat: attach Wikidata Place entities to state legality articles"
```

---

### Task 4: Editorial /100 score parser

**Files:**
- Modify: `src/lib/schema.ts` — add `parseEditorialScore`
- Test: `scripts/verify-schema-helpers.ts`

**Interfaces:**
- Consumes: review HTML strings
- Produces: `parseEditorialScore(html: string): number | null` — first `.v-score` + `.num` integer; else first `.vb-num` + `.big` integer; else `null`. Ignore `.sbar-val` criterion bars. Return value must be an integer 0–100.

- [ ] **Step 1: Write the failing tests**

```ts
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
```

- [ ] **Step 2: Run tests — expect FAIL**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: FAIL — `parseEditorialScore` is not exported.

- [ ] **Step 3: Implement**

```ts
export function parseEditorialScore(html: string): number | null {
  const vScore = html.match(/<div class="v-score"[^>]*>[\s\S]*?<span class="num">(\d{1,3})<\/span>/i);
  const vb = html.match(/<div class="vb-num"[^>]*>[\s\S]*?<span class="big">(\d{1,3})<\/span>/i);
  const raw = vScore?.[1] ?? vb?.[1];
  if (raw == null) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 100) return null;
  return n;
}
```

Prefer `v-score` when both exist (check v-score first).

- [ ] **Step 4: Run tests — expect PASS**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: `verify-schema-helpers: OK`

- [ ] **Step 5: Commit (skip unless user asked)**

```bash
git add src/lib/schema.ts scripts/verify-schema-helpers.ts
git commit -m "feat: parse visible editorial /100 scores for Review JSON-LD"
```

---

### Task 5: Gated AggregateRating hook

**Files:**
- Modify: `src/lib/readerReportsDisplay.ts`
- Test: `scripts/verify-schema-helpers.ts`

**Interfaces:**
- Consumes: `hasSchemaThreshold(slug)`, `READER_REPORT_AGGREGATES`, `brandEntityId(slug)` from `src/data/brandEntities.ts`
- Produces: `attachBrandAggregateRating(graph: { '@graph': unknown }, slug: string): void` — no-op unless `hasSchemaThreshold(slug)`. Otherwise finds the node whose `@id` is `brandEntityId(slug)` and sets `aggregateRating: { '@type': 'AggregateRating', ratingValue, bestRating: 5, worstRating: 1, ratingCount }`. `ratingValue` is `agg.avgRating`. `ratingCount` is `agg.count`. Do not attach to the Review node. Do not invent values.

- [ ] **Step 1: Write the failing tests**

Because `READER_REPORT_AGGREGATES` is a generated empty object, the default case is no-op. Test that shape plus a local stub by importing the function and running the empty-aggregates path. Add a second test that **monkey-patches** is too brittle; instead export a pure helper:

Also export from `readerReportsDisplay.ts`:

```ts
export function aggregateRatingNode(
  avgRating: number,
  count: number,
): Record<string, unknown> | null {
  if (count < SCHEMA_MIN || avgRating == null) return null;
  return {
    '@type': 'AggregateRating',
    ratingValue: avgRating,
    bestRating: 5,
    worstRating: 1,
    ratingCount: count,
  };
}
```

Tests:

```ts
import { aggregateRatingNode, attachBrandAggregateRating } from '../src/lib/readerReportsDisplay';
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
```

- [ ] **Step 2: Run tests — expect FAIL**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: FAIL — `aggregateRatingNode` is not exported.

- [ ] **Step 3: Implement** `aggregateRatingNode` and `attachBrandAggregateRating` in `src/lib/readerReportsDisplay.ts`. `attachBrandAggregateRating` must call `hasSchemaThreshold(slug)` and `aggregateRatingNode(agg.avgRating, agg.count)` and assign onto the matching brand node. If the brand node is missing, return without throwing (graph assembly may still be in progress in tests).

- [ ] **Step 4: Run tests — expect PASS**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: `verify-schema-helpers: OK`

- [ ] **Step 5: Commit (skip unless user asked)**

```bash
git add src/lib/readerReportsDisplay.ts scripts/verify-schema-helpers.ts
git commit -m "feat: gate brand AggregateRating on the ≥10 reader-report threshold"
```

---

### Task 6: Static HTML one-graph consolidator

**Files:**
- Modify: `src/lib/schema.ts` — add `inferStaticPageType`
- Modify: `src/lib/pageChrome.ts` — replace `injectOrgSchema` + `injectWebPageSchema` with `consolidateStaticJsonLd`
- Test: `scripts/verify-schema-helpers.ts`

**Interfaces:**
- Consumes: `buildPageGraph`, `serializeJsonLd`, `parseEditorialScore`, `attachBrandAggregateRating`, `ORG_ID`, `AUTHOR_ID`
- Produces:
  - `inferStaticPageType(canonical: string): { pageType: WebPageType; mainEntityId?: string }`
  - `consolidateStaticJsonLd(html: string): string` — idempotent on `<!--sc-jsonld-graph-->`; no-op if no `</head>` or no same-origin canonical; throws if a JSON-LD block does not parse.

Path table for `inferStaticPageType` (pathname from the canonical URL):

| Path | pageType | mainEntityId |
|---|---|---|
| `/` | `CollectionPage` | `${canonical}#toplist` |
| `/reviews/<slug>/` | `ItemPage` | `${canonical}#review` |
| `/about/` | `AboutPage` | `ORG_ID` |
| `/contact/` | `ContactPage` | omit |
| `/author/<slug>/` | `ProfilePage` | `AUTHOR_ID` |
| anything else | `WebPage` | omit |

`decorateChrome()` becomes:

```ts
export function decorateChrome(html: string): string {
  return injectGoogleAnalytics(
    injectFavicon(consolidateStaticJsonLd(injectComplianceRibbon(html))),
  );
}
```

Delete the `ORG_GRAPH` / `ORG_SCRIPT` constants and stop calling `injectOrgSchema` / `injectWebPageSchema` from `decorateChrome`. Keep the functions only if a test still imports them; otherwise delete them so two graphs cannot come back.

- [ ] **Step 1: Write the failing tests**

```ts
import { inferStaticPageType, ORG_ID, AUTHOR_ID } from '../src/lib/schema';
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
const parsed = JSON.parse(blocks[0][1]) as { '@graph': Array<Record<string, unknown>> };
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
```

- [ ] **Step 2: Run tests — expect FAIL**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: FAIL — `inferStaticPageType` missing and/or multiple JSON-LD scripts (current `injectOrgSchema` + `injectWebPageSchema` + original).

- [ ] **Step 3: Implement `inferStaticPageType` in `schema.ts`**

```ts
export function inferStaticPageType(canonical: string): {
  pageType: WebPageType;
  mainEntityId?: string;
} {
  const path = new URL(canonical).pathname;
  if (path === '/') {
    return { pageType: 'CollectionPage', mainEntityId: `${canonical}#toplist` };
  }
  const review = path.match(/^\/reviews\/([a-z0-9-]+)\/$/);
  if (review) {
    return { pageType: 'ItemPage', mainEntityId: `${canonical}#review` };
  }
  if (path === '/about/') return { pageType: 'AboutPage', mainEntityId: ORG_ID };
  if (path === '/contact/') return { pageType: 'ContactPage' };
  if (/^\/author\/[a-z0-9-]+\/$/.test(path)) {
    return { pageType: 'ProfilePage', mainEntityId: AUTHOR_ID };
  }
  return { pageType: 'WebPage' };
}
```

Implement `consolidateStaticJsonLd` in `pageChrome.ts`:

1. If `html.includes('<!--sc-jsonld-graph-->')` return html.
2. If no `</head>` return html.
3. Read canonical via `/<link rel="canonical" href="([^"]+)"/i`. If missing or not starting with `SITE.origin`, return html.
4. Match all `/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi`. `JSON.parse` each; on failure throw `[schema] JSON-LD does not parse`.
5. Flatten: if parsed value has `@graph` array, take those nodes; else take the object. Strip `@context` from each.
6. Split nodes:
   - `BreadcrumbList` → convert to `Crumb[]` (`name` + path from `item` URL pathname, last crumb path = canonical pathname) and **do not** keep the node.
   - Foundation discard: `@id` ends with `#organization`, `#website`, `#person`, `#logo`, or `#webpage`, OR `@type` is `Organization`/`OnlineBusiness`/`WebSite`/`Person`/`WebPage`/`CollectionPage`/`ItemPage`/`AboutPage`/`ContactPage`/`ProfilePage` **unless** `@id` includes `#brand`.
   - Everything else is a content node (Review, FAQPage, ItemList, brand Organization, ImageObject, etc.).
7. If canonical path is `/reviews/<slug>/`, walk content nodes with `@type === 'Review'`. `parseEditorialScore(html)` → if number, set `reviewRating: { '@type': 'Rating', ratingValue, bestRating: 100, worstRating: 0 }`; if null, `delete node.reviewRating`.
8. Title from `<title>`, description from meta description (same regexes as today’s `injectWebPageSchema`).
9. `const inferred = inferStaticPageType(canonical)`.
10. `const graph = buildPageGraph({ url: canonical, pageType: inferred.pageType, title: title ?? canonical, description: description ?? '', breadcrumbs, mainEntityId: inferred.mainEntityId, nodes: contentNodes })`.
11. Review slug from path: `attachBrandAggregateRating(graph, slug)`.
12. Strip every JSON-LD `<script>` (and leftover `<!--sc-org-graph-->` / `<!--sc-webpage-node-->` comments).
13. Insert before `</head>`:

```ts
const GRAPH_MARKER = '<!--sc-jsonld-graph-->';
const script = `${GRAPH_MARKER}\n<script type="application/ld+json">${serializeJsonLd(graph)}</script>`;
```

14. Homepage: if extracted breadcrumbs length is 0 or a single Home crumb, pass `breadcrumbs: []` so `buildPageGraph` omits BreadcrumbList.

If a review page’s content nodes include no Review `@id` ending in `#review`, throw `[schema] Review node missing on ${canonical}`.

Remove `injectOrgSchema` / `injectWebPageSchema` from `decorateChrome`. Delete `ORG_GRAPH` so Person/`founder` comments cannot drift.

- [ ] **Step 4: Run tests — expect PASS**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: `verify-schema-helpers: OK`

Run: `npx tsx scripts/verify-schema.ts`

Expected: still OK on source HTML (multiple blocks allowed on source).

- [ ] **Step 5: Commit (skip unless user asked)**

```bash
git add src/lib/schema.ts src/lib/pageChrome.ts scripts/verify-schema-helpers.ts
git commit -m "feat: collapse static HTML JSON-LD into one buildPageGraph @graph"
```

---

### Task 7: Built-output `schema:check`

**Files:**
- Create: `scripts/verify-schema-built.ts`
- Modify: `package.json` scripts
- Test: the new script itself (run after a build)

**Interfaces:**
- Consumes: `dist/**/*.html`, `READER_REPORT_AGGREGATES`, `parseEditorialScore`, `SITE.origin`
- Produces: `npm run schema:check` exits 0 only when every indexable built HTML file passes the assertions below. Wire into `package.json` `ci` **after** `npm run build`. Do **not** put it in `prebuild`.

Skip files whose URL path starts with `/bonuses/` (gateway). Skip `404.html` if present.

For each remaining `dist/**/*.html`:

1. Count `application/ld+json` scripts === 1
2. `JSON.parse` succeeds
3. Value is `{ '@context': 'https://schema.org', '@graph': Node[] }`
4. Every internal `{ '@id': 'https://sweepstakeswiz.com/...' }` reference (object with only `@id`) resolves to a defined node in the same graph
5. Graph contains `#organization`, `#website`, and author `#person`
6. No `SearchAction`, `ClaimReview`, `QAPage`, `SpecialAnnouncement`; no `potentialAction`
7. No `aggregateRating` / `@type: AggregateRating` unless the review slug’s `READER_REPORT_AGGREGATES[slug].count >= 10`
8. No string value matching `/gemified|track\.|clickid=/i` in the JSON
9. If a Review node has `reviewRating`, then `bestRating === 100`, `worstRating === 0`, and `ratingValue === parseEditorialScore(html)` when the parser returns a number
10. The raw script text has no unescaped `<` character (the `\u003c` guard)

- [ ] **Step 1: Write `scripts/verify-schema-built.ts`**

Use the same `walkNodes` / defined-vs-referenced pattern as `scripts/verify-schema.ts`. Read files with `readdirSync` recursive over `dist`. If `dist/` is missing, print `run astro build first` and exit 1.

Collect errors in an array; print them; `process.exit(1)` if any.

- [ ] **Step 2: Add npm scripts**

In `package.json`:

```json
"schema:check": "tsx scripts/verify-schema-built.ts",
```

Change `ci` so the tail is:

```
... && npm run build && npm run schema:check && npm run verify:odds:integration
```

Keep `"schema:verify": "tsx scripts/verify-schema.ts && tsx scripts/verify-schema-helpers.ts"` and keep it in `prebuild`.

- [ ] **Step 3: Run helper tests then a real build check**

Run: `npx tsx scripts/verify-schema-helpers.ts`

Expected: OK

Run: `npm run schema:verify`

Expected: OK

Then, if `dist/` exists from a prior build, `npm run schema:check`. If `dist/` is missing, run `npm run build` then `npm run schema:check`.

Expected: `schema:check` OK. If a built review still has `bestRating: 5`, the consolidator is not on that path — fix Task 6, do not weaken the assertion.

- [ ] **Step 4: Commit (skip unless user asked)**

```bash
git add scripts/verify-schema-built.ts package.json
git commit -m "test: assert one JSON-LD @graph on every built HTML page"
```

---

## Self-review (spec coverage)

| Spec section | Task |
|---|---|
| §3 one assembler / no SchemaGraph | Global constraints + Task 6 |
| §3.1 serializeJsonLd | Task 1 |
| §3.2 always-on Person | Task 2 |
| §3.3 breadcrumb last item / homepage omit | Task 2 + Task 6 step 14 |
| §4 foundation upgrades / drop founder / logo dims | Task 1 (dims) + Task 2 |
| §5 static consolidator + trust page types | Task 6 |
| §6 Wikidata Place | Task 3 |
| §7 /100 reviewRating | Task 4 + Task 6 step 7 |
| §8 AggregateRating hook | Task 5 + Task 6 step 11 |
| §9 throws on bad JSON / missing logo / Q-id mismatch | Tasks 1, 3, 6 |
| §10 schema:check on dist | Task 7 |
| §11 follow-ups not in this plan | listed as non-goals |
| Source HTML may keep 4.x/5 | Task 7 + Global Constraints |

No placeholders. Types: `parseEditorialScore`, `inferStaticPageType`, `serializeJsonLd`, `STATE_WIKIDATA`, `stateWikidataIri`, `assertTrackerWikidata`, `aggregateRatingNode`, `attachBrandAggregateRating`, `consolidateStaticJsonLd` are defined in the task that first produces them and used with the same names later.
