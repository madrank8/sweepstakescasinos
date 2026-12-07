/**
 * Post-build JSON-LD contract (docs/superpowers/specs/2026-08-19-jsonld-gapfill-design.md §10).
 *
 * Walks built HTML under dist/ after `astro build` and asserts one valid @graph per
 * indexable page. Source HTML may still contain legacy 4.x/5 ratings;
 * this gate checks what actually ships.
 *
 * Run: npm run schema:check
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { READER_REPORT_AGGREGATES } from '../src/data/readerReports.generated';
import { SITE } from '../src/data/site';
import { parseEditorialScore } from '../src/lib/schema';
import { decorateChrome } from '../src/lib/pageChrome';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');
const ORIGIN = SITE.origin;
const AUTHOR_ID = `${ORIGIN}/author/${SITE.authorSlug}/#person`;
const ORG_ID = `${ORIGIN}/#organization`;
const WEBSITE_ID = `${ORIGIN}/#website`;
const AGGREGATE_MIN = 10;

const BANNED_TYPES = new Set([
  'SearchAction',
  'ClaimReview',
  'QAPage',
  'SpecialAnnouncement',
]);

const errors: string[] = [];
const fail = (file: string, msg: string) => errors.push(`${file}: ${msg}`);

type Node = Record<string, unknown>;

function walkHtml(dir: string, acc: string[] = []): string[] {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry);
    const st = statSync(abs);
    if (st.isDirectory()) {
      walkHtml(abs, acc);
      continue;
    }
    if (st.isFile() && entry.endsWith('.html')) acc.push(abs);
  }
  return acc;
}

function shouldSkip(rel: string, html: string): boolean {
  const posix = rel.replaceAll('\\', '/');
  if (posix === '404.html' || posix.endsWith('/404.html')) return true;
  if (posix.includes('/bonuses/') || posix.startsWith('bonuses/')) return true;
  if (posix.includes('/partials/') || posix.startsWith('partials/')) return true;
  if (posix.includes('/prototypes/') || posix.startsWith('prototypes/')) return true;
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/i)?.[1];
  if (!canonical || !canonical.startsWith(ORIGIN)) return true;
  return false;
}

function walkNodes(value: unknown, visit: (node: Node) => void): void {
  if (Array.isArray(value)) {
    for (const v of value) walkNodes(v, visit);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  visit(value as Node);
  for (const v of Object.values(value as Node)) walkNodes(v, visit);
}

function reviewSlugFromLabel(label: string): string | null {
  const built = label.replaceAll('\\', '/').match(/reviews\/([a-z0-9-]+)\/index\.html$/);
  if (built) return built[1];
  const source = label.replaceAll('\\', '/').match(/reviews\/([a-z0-9-]+)\.html$/);
  return source ? source[1] : null;
}

function verifyHtml(label: string, html: string): void {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (blocks.length !== 1) {
    fail(label, `expected exactly one JSON-LD script, found ${blocks.length}`);
    return;
  }
  const raw = blocks[0][1];
  if (raw.includes('<')) {
    fail(label, 'JSON-LD script contains unescaped <');
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    fail(label, `JSON-LD does not parse: ${(e as Error).message.slice(0, 80)}`);
    return;
  }
  if (!json || typeof json !== 'object') {
    fail(label, 'JSON-LD is not an object');
    return;
  }
  const doc = json as Node;
  if (doc['@context'] !== 'https://schema.org') {
    fail(label, `missing schema.org @context`);
  }
  const graph = doc['@graph'];
  if (!Array.isArray(graph)) {
    fail(label, 'missing @graph array');
    return;
  }

  const defined = new Set<string>();
  const referenced = new Set<string>();
  let sawAggregate = false;

  walkNodes(doc, (node) => {
    const type = node['@type'];
    if (typeof type === 'string' && BANNED_TYPES.has(type)) {
      fail(label, `banned/deprecated schema type "${type}"`);
    }
    if ('potentialAction' in node) {
      fail(label, 'potentialAction present (SearchAction is deprecated — do not emit)');
    }
    const id = node['@id'];
    if (typeof id === 'string') {
      if (Object.keys(node).length === 1) referenced.add(id);
      else defined.add(id);
    }
    if ('aggregateRating' in node || type === 'AggregateRating') sawAggregate = true;
    if (type === 'Review' && node.reviewRating && typeof node.reviewRating === 'object') {
      const rating = node.reviewRating as Node;
      if (rating.bestRating !== 100 || rating.worstRating !== 0) {
        fail(label, `reviewRating must use 0–100 scale, got best=${rating.bestRating} worst=${rating.worstRating}`);
      }
      const visible = parseEditorialScore(html);
      if (visible != null && rating.ratingValue !== visible) {
        fail(label, `reviewRating.ratingValue ${rating.ratingValue} != visible overall ${visible}`);
      }
    }
  });

  for (const required of [ORG_ID, WEBSITE_ID, AUTHOR_ID]) {
    if (!defined.has(required)) fail(label, `missing foundation @id ${required}`);
  }

  for (const ref of referenced) {
    if (!ref.startsWith(ORIGIN) || !ref.includes('#')) continue;
    if (!defined.has(ref)) fail(label, `unresolved @id reference: ${ref}`);
  }

  const blob = JSON.stringify(doc);
  if (/gemified|clickid=/i.test(blob)) {
    fail(label, 'tracker/affiliate URL leaked into JSON-LD');
  }

  if (sawAggregate) {
    const slug = reviewSlugFromLabel(label);
    const agg = slug ? READER_REPORT_AGGREGATES[slug] : undefined;
    if (!slug || !agg || agg.count < AGGREGATE_MIN) {
      fail(
        label,
        `AggregateRating emitted but brand "${slug ?? label}" has ${agg?.count ?? 0} approved reports (< ${AGGREGATE_MIN})`,
      );
    }
  }
}

function verifyDistFile(abs: string): void {
  const rel = relative(DIST, abs);
  const html = readFileSync(abs, 'utf8');
  if (shouldSkip(rel, html)) return;
  verifyHtml(rel, html);
}

function verifyDecoratedSources(): void {
  const extras = [
    'index.html',
    'about.html',
    'contact.html',
    'how-we-rate.html',
    'editorial-policy.html',
    'responsible-gaming.html',
  ];
  const authorDir = join(ROOT, 'author');
  if (existsSync(authorDir)) {
    for (const f of readdirSync(authorDir)) {
      if (f.endsWith('.html')) extras.push(`author/${f}`);
    }
  }
  const reviewsDir = join(ROOT, 'reviews');
  if (existsSync(reviewsDir)) {
    for (const f of readdirSync(reviewsDir).sort()) {
      if (f.endsWith('.html')) extras.push(`reviews/${f}`);
    }
  }
  for (const rel of extras) {
    const abs = join(ROOT, rel);
    if (!existsSync(abs)) continue;
    verifyHtml(`source:${rel}`, decorateChrome(readFileSync(abs, 'utf8')));
  }
}

if (!existsSync(DIST)) {
  console.error('[schema:check] dist/ missing — run astro build first');
  process.exit(1);
}

const files = walkHtml(DIST);
if (files.length === 0) {
  console.error('[schema:check] no HTML files in dist/');
  process.exit(1);
}

for (const f of files) verifyDistFile(f);
verifyDecoratedSources();

if (errors.length > 0) {
  console.error(`\n[schema:check] ${errors.length} error(s):\n`);
  for (const e of errors) console.error(`  ✗ ${e}`);
  process.exit(1);
}
console.log(`[schema:check] OK — ${files.filter((f) => !shouldSkip(relative(DIST, f), readFileSync(f, 'utf8'))).length} built pages validated.`);
