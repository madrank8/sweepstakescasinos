# JSON-LD Gap-Fill Design — Sweepstakes Wiz

> Date: 2026-08-19
> Issue: `sw-fbz` (implementation), design tracked as `sw-cvq`
> Status: Draft for review
> Decision: **Extend the existing `buildPageGraph()` pipeline.** Do not create a second schema tree.
> Source: Cowork handoff `cursor-schema-jsonld.md` (live-site audit) reconciled against this repo’s July 2026 schema work (`docs/schema-markup-plan.md` phases 1–4).

---

## 1. Problem

The Cowork handoff assumed 152 URLs with zero JSON-LD. This repo already ships a connected entity graph:

- `src/lib/schema.ts` — `buildPageGraph()`, foundation nodes, FAQ/Legislation/breadcrumb helpers, unresolved-`@id` throw
- `src/layouts/ContentLayout.astro` — one `@graph` script for native Astro routes
- `src/lib/pageChrome.ts` — `injectOrgSchema` + `injectWebPageSchema` on static HTML (reviews, homepage, trust pages)
- `npm run schema:verify` in `prebuild` (`scripts/verify-schema.ts`)

That is why a greenfield `src/lib/schema/` + `SchemaGraph.astro` rebuild is rejected: it would duplicate `@id`s and fight two render paths.

What is still wrong relative to the handoff and to content–schema parity:

1. Review pages show editorial scores on a **100-point scale** (`.v-score .num` or `.vb-num .big`). JSON-LD still emits `ratingValue` 4.x with `bestRating` 5. That is a rhubarb / YMYL mismatch.
2. Static HTML pages emit **multiple** `application/ld+json` blocks (page graph + injected Org + injected WebPage). Astro routes already emit one. The handoff’s one-graph rule is unmet on the money templates.
3. Trust pages are untyped (`about.html` is a generic WebPage, not `AboutPage`).
4. `Person` is always injected on static HTML, but Astro pages only append it when a content node references `AUTHOR_ID`.
5. No `AggregateRating` emitter exists yet (correctly gated; `hasSchemaThreshold()` already lives in `readerReportsDisplay.ts`).
6. State `Article.about` uses a `Thing` name, not a Wikidata-backed `Place` (tracker has `wikidata_id` but fallback data is `null`).
7. `schema:verify` checks **source** HTML and pretends chrome-injected `@id`s are present. It does not assert one graph on built output.

---

## 2. Non-goals

- Do **not** change shipped `@id`s. Author stays `https://sweepstakeswiz.com/author/ilija-milosevic/#person` (not `/#ilija-milosevic`). Org/WebSite/brand/page fragments stay as in `docs/schema-markup-plan.md` §3.1.
- Do **not** add `src/lib/schema/` or `SchemaGraph.astro`. `schema.ts` + `ContentLayout` + `pageChrome` remain the three surfaces.
- Do **not** emit `AggregateRating` while `READER_REPORT_AGGREGATES` is empty / below 10. Wire the hook only.
- Do **not** add `sameAs` URLs that are not live today. Keep YouTube org + LinkedIn author. No X, Crunchbase, or Knowledge Panel kgmid until they exist.
- Do **not** add `foundingDate`. It is not stated on `/about/` or any other page (parity).
- Do **not** keep `Organization.founder`. No public page calls Ilija the founder. Keep `Person.worksFor` → `#organization`.
- Do **not** put Gemified / `/bonuses/<slug>/` tracker URLs in JSON-LD. Brand `url` remains the official homepage from `brandEntities.ts`.
- Do **not** add schema on robots-disallowed bonus gateway URLs.
- Do **not** promise FAQ rich results. Keep `FAQPage` for extraction only.
- Do **not** invent Wikidata Q-ids at emit time. Use a committed lookup map (see §6).

---

## 3. Architecture

One assembler: `buildPageGraph()` in `src/lib/schema.ts`.

```
Content nodes (Review, Article, ItemList, FAQ, …)
        │
        ▼
buildPageGraph()  →  { "@context": schema.org, "@graph": [Org, WebSite, Person, WebPage, Breadcrumb?, …content] }
        │
        ├── ContentLayout.astro     (Astro MDX/routes)  → serializeJsonLd()
        └── decorateChrome()        (static HTML via staticHtml.js / affiliateHtml.ts)
              └── consolidateStaticJsonLd()  parses existing <script> blocks, rebuilds via buildPageGraph, replaces all of them
```

`injectOrgSchema` and `injectWebPageSchema` go away as separate scripts. Their job moves into `consolidateStaticJsonLd()`, which always produces the same foundation as Astro pages.

### 3.1 `serializeJsonLd(graph)`

New helper in `schema.ts`:

```
JSON.stringify(graph).replace(/</g, '\\u003c')
```

Used by `ContentLayout.astro` (`set:html`) and by the static consolidator. Prevents `</script>` breakout inside strings.

### 3.2 Always-on Person

`buildPageGraph()` always inserts `authorPersonNode()` in the foundation array (today it only auto-appends when referenced). Org + WebSite + Person are therefore byte-identical on every page.

### 3.3 Breadcrumb last item

`breadcrumbNode()` omits `item` on the **last** `ListItem` (current page). Earlier crumbs keep absolute URLs. Homepage: omit `BreadcrumbList` entirely if the visible trail is a single “Home” crumb.

---

## 4. Foundation entity upgrades

Keep existing `@id`s. Change payload only where visible or already true.

| Field | Change |
|---|---|
| `@type` | `Organization` → `OnlineBusiness` (accurate: affiliate editorial site; still an Organization subtype chain) |
| `alternateName` | array: `["SweepstakesWiz", "SweepstakesWiz.com", "sweepstakeswiz.com"]` — all appear in chrome/copy |
| `description` | Use the on-`/about/` sentence: independent editorial review site; not a casino; does not run sweepstakes; does not hold player money |
| `actionableFeedbackPolicy` | `https://sweepstakeswiz.com/contact/` (page exists; about page points here) |
| `publishingPrinciples` | keep `/editorial-policy/` |
| `areaServed` | keep United States |
| `knowsAbout` | keep topical-map list; add the named bills already on-site (`California AB-831`, `New York S5935`) |
| `logo` | keep `SITE.logo` (`/sweepstakeslogo/sweepstakeswiz.png`); **width/height from `pngDimensions()`**, not hardcoded 621×410. If `public/` is missing (unit tests / import before `generate:pages`), read the same file from repo-root `sweepstakeslogo/` — still throw if the PNG is absent |
| `founder` | **remove** |
| `sameAs` | YouTube only (`https://www.youtube.com/@SweepstakesWiz`) |
| `contactPoint` | keep (email + `/contact/` are on-page) |
| WebSite | add `alternateName: "SweepstakesWiz"`; keep no `potentialAction` |
| Person | unchanged `@id`, LinkedIn `sameAs`, `/author/ilija-milosevic/` url, existing headshot |

---

## 5. Static HTML: one graph + page types

`decorateChrome()` pipeline becomes:

1. favicons, GA, compliance ribbon (unchanged)
2. **`consolidateStaticJsonLd(html)`** (replaces injectOrg + injectWebPage)
   - Parse every `application/ld+json` block; `JSON.parse` failure throws (build must not ship broken JSON)
   - Flatten `@graph` arrays; drop any `@context`
   - Classify nodes: foundation types (`OnlineBusiness`/`Organization`, `WebSite`, `Person`, `WebPage`/`ItemPage`/…) are discarded (rebuilt); content types (`Review`, `FAQPage`, `ItemList`, `BreadcrumbList`, brand `Organization` with `#brand`) are kept
   - Infer `pageType` + `mainEntityId` from canonical path (table below)
   - For review URLs: rewrite `Review.reviewRating` from the visible overall score (§7)
   - For review URLs: optionally attach gated `aggregateRating` to the brand node (§8)
   - `buildPageGraph({ url, pageType, title, description, breadcrumbs, mainEntityId, nodes })`
   - Strip all old JSON-LD scripts; insert one script before `</head>`

Path → WebPage subtype (static files only; Astro routes already set `pageType`):

| Path | `pageType` | `mainEntity` |
|---|---|---|
| `/` | `CollectionPage` | `#toplist` if that ItemList `@id` exists, else `#list` |
| `/reviews/<slug>/` | `ItemPage` | `#review` |
| `/about/` | `AboutPage` | `#organization` |
| `/contact/` | `ContactPage` | — |
| `/author/<slug>/` | `ProfilePage` | author Person `@id` |
| `/how-we-rate/`, `/editorial-policy/`, `/responsible-gaming/`, legal | `WebPage` | — |

Astro routes keep passing `pageType` themselves (`CollectionPage` on hubs, `WebPage` + Article/NewsArticle on spokes). No change to `/bonuses/[slug]` gateway.

---

## 6. State pages — Wikidata Place

Add `STATE_WIKIDATA: Record<UsStateCode, \`Q${string}\`>` next to `US_STATES` in `src/data/usStates.ts`.

These are the public Wikidata Q-ids for the 50 states + DC (e.g. California `Q99`, New York `Q1384`, Texas `Q1439`, DC `Q61`). Implementation **must verify the full map once against Wikidata** before commit; if a tracker `wikidata_id` is non-null and disagrees with the map, the build throws.

On `src/routes/states/[slug].astro`, `Article.about` becomes:

1. `{ "@type": "Place", "name": "<State>", "sameAs": "https://www.wikidata.org/wiki/<Qid>" }`
2. Existing sweepstakes-casino Thing
3. Existing `Legislation` `@id` refs when bills are on-page (already true)

Do not add a `Legislation` entity for a bill that is not named in the rendered body.

---

## 7. Review `reviewRating` parity

Visible overall score is **N/100**, not 4.x/5.

Parser (used only at consolidate time, against the same HTML the user sees):

1. `.v-score .num` text → integer
2. else `.vb-num .big` text → integer
3. else no overall score → **omit `reviewRating` entirely**

Emit:

```
"reviewRating": { "@type": "Rating", "ratingValue": 88, "bestRating": 100, "worstRating": 0 }
```

`ratingValue` is a number (not `"4.5"`). Criterion bars (Trustpilot 88/100, etc.) are **not** the overall score and must not be used.

Do not convert 4.5×20. McLuck’s visible overall is 88/100 while schema currently says 4.5/5 — those are different numbers; the 100-point figure wins because that is the hero score.

Pros/cons `positiveNotes` / `negativeNotes` already come from on-page lists; leave them. `itemReviewed.url` stays `brand.officialUrl`.

---

## 8. AggregateRating hook (default off)

`src/lib/readerReportsDisplay.ts` already has `SCHEMA_MIN = 10` and `hasSchemaThreshold(slug)`.

When consolidating a review page, **if and only if** `hasSchemaThreshold(slug)`:

- The Reader Reports block is already injected into the HTML (`avgRating /5` + count are visible)
- Append to the brand Organization node (not the Review node):

```
"aggregateRating": {
  "@type": "AggregateRating",
  "ratingValue": <avgRating>,
  "bestRating": 5,
  "worstRating": 1,
  "ratingCount": <count>
}
```

`avgRating` in the generated aggregates is on a 5-point reader scale and is the number rendered in the Reader Reports blurb — keep that scale; do not mix it with editorial /100.

Today `READER_REPORT_AGGREGATES` is `{}`. The hook is therefore inert until the aggregate pipeline fills a brand at ≥10. `schema:verify` already fails if `AggregateRating` appears below the gate; keep that check on **built** HTML too.

---

## 9. Error handling

- `buildPageGraph()` continues to throw on non-ISO dates and unresolved internal `@id`s.
- `consolidateStaticJsonLd()` throws if a JSON-LD block does not parse, or if a review path has a `Review` node whose `@id` is missing.
- Logo dimensions unresolved after public/ + repo-root fallback → throw (broken ImageObject is worse than a missing dim).
- Tracker Q-id mismatch vs `STATE_WIKIDATA` → throw.

No silent fallback that ships empty `mainEntity: []` FAQ pages (`faqPageNode` already returns null).

---

## 10. Testing / CI

Keep `scripts/verify-schema.ts` on **source** HTML (parse, banned types, ISO dates, aggregate gate). Source review files may still contain the old 4.x/5 `reviewRating`; do **not** enforce `bestRating === 100` there. Chrome-injected IDs may still be treated as present for the source pass. The **shipped contract** (one graph, /100 ratings, resolved `@id`s) lives on built output.

Add `scripts/verify-schema-built.ts` (`npm run schema:check`):

Walk `dist/**/*.html` (skip `/bonuses/` if present) and assert:

1. Exactly one `application/ld+json` block
2. `JSON.parse` succeeds
3. `@graph` is an array; every internal `{ "@id" }` ref resolves in that graph
4. Foundation `@id`s present: `#organization`, `#website`, author `#person`
5. No `AggregateRating` / `aggregateRating` unless that brand’s `READER_REPORT_AGGREGATES.count >= 10`
6. No banned types: `SearchAction`, `ClaimReview`, `QAPage`, `SpecialAnnouncement`
7. No `potentialAction`
8. No Gemified / click-tracker hostnames in any string URL
9. Review pages: if `reviewRating` exists, `bestRating === 100` and `ratingValue` equals the visible overall integer in that HTML
10. `<` does not appear unescaped as a raw `<` inside the JSON-LD script (the `\u003c` guard)

Wire `schema:check` into `package.json` `ci` **after** `astro build` (cannot live in `prebuild`). Keep `schema:verify` in `prebuild`.

Extend `scripts/verify-schema-helpers.ts` with unit cases:

- `serializeJsonLd` escapes `<`
- `breadcrumbNode` omits last `item`
- `buildPageGraph` always includes Person
- `hasSchemaThreshold` false → consolidator does not emit `aggregateRating`
- Review rating parser: v-score vs vb-num vs missing

---

## 11. Out-of-scope follow-ups (file as beads, do not implement here)

- Live X / LinkedIn company / Crunchbase `sameAs` once profiles exist
- Google kgmid when a Knowledge Panel exists
- `foundingDate` if `/about/` ever states a year
- Splitting `schema.ts` into a folder if it grows past ~700 lines
- Manual Rich Results Test after deploy (`/`, `/reviews/mcluck/`, `/states/california/`, one guide, one news, `/about/`) — human step, not CI

---

## 12. Acceptance criteria

- [ ] Every indexable built HTML file has exactly one valid `@graph`; zero orphan `@id` refs
- [ ] Organization + WebSite + Person nodes are identical across pages (same `@id`, same identity facts)
- [ ] `sameAs` contains only the live YouTube (org) and LinkedIn (author) URLs
- [ ] No `AggregateRating` unless a brand has ≥10 approved reports **and** those numbers are visible in Reader Reports
- [ ] Editorial `reviewRating` uses the visible /100 overall score, or is omitted
- [ ] No affiliate/tracker URLs in JSON-LD
- [ ] `schema:verify` stays green in `prebuild`; `schema:check` is green in `ci` after build
- [ ] Shipped author/org/brand `@id`s unchanged
- [ ] `Organization.founder` removed; `Person.worksFor` retained

---

## 13. Implementation order

1. Foundation: `OnlineBusiness`, description, `actionableFeedbackPolicy`, `alternateName`, drop `founder`, `pngDimensions` logo, always-on Person, `serializeJsonLd`, breadcrumb last-item
2. `STATE_WIKIDATA` map + state `Article.about` Place
3. Static consolidator in `pageChrome` (one graph + page types)
4. Review rating parser → /100
5. AggregateRating hook behind `hasSchemaThreshold`
6. `schema:check` on `dist/` + helper tests
7. Trust-page subtypes via consolidator path table (no hand-edits of 29 review files required if consolidator rewrites at decorate time)

Review HTML source can keep its current 4.x/5 JSON-LD; the consolidator is the single writer of what ships.
