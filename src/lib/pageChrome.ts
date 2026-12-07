/**
 * Global, persistent compliance UI injected server-side into every rendered
 * page (static + SSR). Guarantees the required trust elements appear sitewide
 * regardless of whether a page uses shared partials or inline markup:
 *   - 21+ age badge
 *   - "no real-money gambling" framing (AEO/iGaming veto safety)
 *   - Responsible-gaming link + 1-800-GAMBLER
 *   - Affiliate disclosure link
 *   - "Reviewed by <author> · Updated <date>" editorial line
 *
 * The `__UPDATED_DATE__` token is replaced downstream by stampUpdatedDate().
 */

const RIBBON_MARKER = '<!--sc-trust-ribbon-->';

const RIBBON = `${RIBBON_MARKER}
<style>
.sc-trust-ribbon{display:flex;flex-wrap:wrap;align-items:center;gap:5px 12px;justify-content:center;background:#0a1628;color:#cbd5e1;font:600 12px/1.45 'DM Sans',system-ui,-apple-system,sans-serif;padding:7px 14px;border-bottom:1px solid rgba(255,255,255,.08);text-align:center;}
.sc-trust-ribbon a{color:#fbbf24;text-decoration:none;}
.sc-trust-ribbon a:hover{text-decoration:underline;}
.sc-trust-ribbon .sc-tr-badge{background:#fbbf24;color:#0a1628;font-weight:800;border-radius:4px;padding:1px 6px;letter-spacing:.02em;}
.sc-trust-ribbon .sc-tr-sep{opacity:.32;}
@media(max-width:560px){.sc-trust-ribbon{font-size:11px;gap:4px 9px;}}
</style>
<div class="sc-trust-ribbon" role="note" aria-label="Age, responsible gaming and affiliate disclosure">
  <span class="sc-tr-badge">21+</span>
  <span>Sweepstakes play &middot; no real-money gambling</span>
  <span class="sc-tr-sep">&middot;</span>
  <a href="/responsible-gaming/">Play responsibly</a>
  <a href="https://www.ncpgambling.org/" rel="noopener noreferrer" target="_blank">1-800-GAMBLER</a>
  <span class="sc-tr-sep">&middot;</span>
  <a href="/legal/affiliate-disclosure/">Affiliate disclosure</a>
  <span class="sc-tr-sep">&middot;</span>
  <span>Reviewed by <a href="/author/ilija-milosevic/">Ilija Milosevic</a> &middot; Updated __UPDATED_DATE__</span>
</div>`;

const BODY_OPEN = /<body\b[^>]*>/i;

/**
 * Insert the compliance ribbon immediately after the opening <body> tag.
 * Idempotent (no-op if already present); leaves pages without a <body> tag
 * unchanged.
 */
export function injectComplianceRibbon(html: string): string {
  if (html.includes(RIBBON_MARKER)) return html;
  return html.replace(BODY_OPEN, (match) => `${match}\n${RIBBON}`);
}

import { SITE } from '../data/site';
import {
  buildPageGraph,
  inferStaticPageType,
  parseEditorialScore,
  serializeJsonLd,
  type Crumb,
} from './schema';
import { attachBrandAggregateRating } from './brandAggregateRating';

type SchemaNode = Record<string, unknown>;

const GRAPH_MARKER = '<!--sc-jsonld-graph-->';
const JSON_LD_SCRIPT =
  /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
const FOUNDATION_TYPES = new Set([
  'Organization',
  'OnlineBusiness',
  'WebSite',
  'Person',
  'WebPage',
  'CollectionPage',
  'ItemPage',
  'AboutPage',
  'ContactPage',
  'ProfilePage',
]);

function flattenJsonLd(raw: unknown): SchemaNode[] {
  if (Array.isArray(raw)) return raw.filter((n) => n && typeof n === 'object') as SchemaNode[];
  if (!raw || typeof raw !== 'object') return [];
  const obj = raw as SchemaNode;
  if (Array.isArray(obj['@graph'])) {
    return obj['@graph'].filter((n) => n && typeof n === 'object') as SchemaNode[];
  }
  return [obj];
}

function stripContext(node: SchemaNode): SchemaNode {
  const { ['@context']: _ctx, ...rest } = node;
  return rest;
}

function isFoundationNode(node: SchemaNode): boolean {
  const id = typeof node['@id'] === 'string' ? node['@id'] : '';
  if (id.includes('#brand')) return false;
  if (
    id.endsWith('#organization') ||
    id.endsWith('#website') ||
    id.endsWith('#person') ||
    id.endsWith('#logo') ||
    id.endsWith('#webpage')
  ) {
    return true;
  }
  const type = node['@type'];
  return typeof type === 'string' && FOUNDATION_TYPES.has(type);
}

function pathFromUrl(url: string): string {
  const pathname = new URL(url).pathname;
  if (pathname === '/') return '/';
  return pathname.endsWith('/') ? pathname : `${pathname}/`;
}

function crumbsFromBreadcrumb(node: SchemaNode, canonical: string): Crumb[] {
  const elements = node.itemListElement;
  if (!Array.isArray(elements)) return [];
  const sorted = [...elements]
    .filter((el) => el && typeof el === 'object')
    .sort(
      (a, b) =>
        Number((a as SchemaNode).position ?? 0) - Number((b as SchemaNode).position ?? 0),
    ) as SchemaNode[];
  return sorted.map((el, i) => {
    const name = String(el.name ?? '');
    const item = typeof el.item === 'string' ? el.item : null;
    const path =
      item && item.startsWith(SITE.origin)
        ? pathFromUrl(item)
        : i === sorted.length - 1
          ? pathFromUrl(canonical)
          : '/';
    return { name, path };
  });
}

function applyEditorialRating(nodes: SchemaNode[], html: string): void {
  const score = parseEditorialScore(html);
  for (const node of nodes) {
    if (node['@type'] !== 'Review') continue;
    if (score == null) {
      delete node.reviewRating;
    } else {
      node.reviewRating = {
        '@type': 'Rating',
        ratingValue: score,
        bestRating: 100,
        worstRating: 0,
      };
    }
  }
}

/**
 * Collapse every JSON-LD script on a static HTML page into one @graph via
 * buildPageGraph(). Idempotent; no-op without </head> or a same-origin canonical.
 */
export function consolidateStaticJsonLd(html: string): string {
  if (html.includes(GRAPH_MARKER)) return html;
  if (!/<\/head>/i.test(html)) return html;
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/i)?.[1];
  if (!canonical || !canonical.startsWith(SITE.origin)) return html;

  const contentNodes: SchemaNode[] = [];
  let breadcrumbs: Crumb[] = [];
  JSON_LD_SCRIPT.lastIndex = 0;
  for (const m of html.matchAll(JSON_LD_SCRIPT)) {
    let json: unknown;
    try {
      json = JSON.parse(m[1]);
    } catch (e) {
      throw new Error(`[schema] JSON-LD does not parse: ${(e as Error).message}`);
    }
    for (const raw of flattenJsonLd(json)) {
      const node = stripContext(raw);
      if (node['@type'] === 'BreadcrumbList') {
        breadcrumbs = crumbsFromBreadcrumb(node, canonical);
        continue;
      }
      if (isFoundationNode(node)) continue;
      contentNodes.push(node);
    }
  }

  const reviewMatch = new URL(canonical).pathname.match(/^\/reviews\/([a-z0-9-]+)\/$/);
  if (reviewMatch) {
    applyEditorialRating(contentNodes, html);
    const hasReview = contentNodes.some(
      (n) => n['@type'] === 'Review' && n['@id'] === `${canonical}#review`,
    );
    if (!hasReview) {
      throw new Error(`[schema] Review node missing on ${canonical}`);
    }
  }

  if (breadcrumbs.length <= 1) breadcrumbs = [];

  const title = html.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim();
  const description = html.match(/<meta name="description" content="([^"]*)"/i)?.[1];
  const inferred = inferStaticPageType(canonical);
  const graph = buildPageGraph({
    url: canonical,
    pageType: inferred.pageType,
    title: title || canonical,
    description: description || '',
    breadcrumbs,
    mainEntityId: inferred.mainEntityId,
    nodes: contentNodes,
  });
  if (reviewMatch) attachBrandAggregateRating(graph, reviewMatch[1]);

  JSON_LD_SCRIPT.lastIndex = 0;
  let next = html.replace(JSON_LD_SCRIPT, '');
  next = next.replace(/<!--sc-org-graph-->\s*/g, '');
  next = next.replace(/<!--sc-webpage-node-->\s*/g, '');
  const script = `${GRAPH_MARKER}\n<script type="application/ld+json">${serializeJsonLd(graph)}</script>`;
  return next.replace(/<\/head>/i, `${script}\n</head>`);
}

const HEAD_CLOSE = /<\/head>/i;

const GA_MARKER = '<!--sc-google-analytics-->';
const GOOGLE_ANALYTICS = `${GA_MARKER}
<script async src="https://www.googletagmanager.com/gtag/js?id=G-YS24XQPM4Y"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());

  gtag('config', 'G-YS24XQPM4Y');
</script>`;
const LEGACY_GOOGLE_TAG =
  /\s*(?:<!--\s*Google tag \(gtag\.js\)\s*-->\s*)?<script\s+async\s+src=(["'])(?:https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-[A-Z0-9]+|\/_external\/www\.googletagmanager\.com\/gtag\/js__[^"']+)\1><\/script>\s*<script\b[^>]*>[\s\S]*?gtag\s*\(\s*['"]config['"]\s*,\s*['"]G-[A-Z0-9]+['"][\s\S]*?<\/script>\s*/gi;

/**
 * Replace mirrored legacy gtag snippets with the canonical GA4 tracking tag.
 * Idempotent; no-op for documents without a </head>.
 */
export function injectGoogleAnalytics(html: string): string {
  const withoutLegacyTags = html.replace(LEGACY_GOOGLE_TAG, '\n');
  if (withoutLegacyTags.includes(GA_MARKER)) return withoutLegacyTags;
  return withoutLegacyTags.replace(HEAD_CLOSE, (match) => `${GOOGLE_ANALYTICS}\n${match}`);
}

const FAVICON_MARKER = '<!--sc-favicons-->';

const FAVICONS = `${FAVICON_MARKER}
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/png" href="${SITE.logo.replace('sweepstakeswiz.png', 'sweepstakeswiz-mark.webp')}">
<link rel="apple-touch-icon" href="/sweepstakeslogo/apple-touch-icon.png">`;

/**
 * Inject the Sweepstakes Wiz favicon / touch-icon links before </head>.
 * Idempotent; no-op for documents without a </head>.
 */
export function injectFavicon(html: string): string {
  if (html.includes(FAVICON_MARKER)) return html;
  return html.replace(HEAD_CLOSE, (match) => `${FAVICONS}\n${match}`);
}

/** Apply all global page chrome (favicons + compliance ribbon + one JSON-LD graph + GA4). */
export function decorateChrome(html: string): string {
  return injectGoogleAnalytics(
    injectFavicon(consolidateStaticJsonLd(injectComplianceRibbon(html))),
  );
}

/**
 * Raw markup accessors for native Astro layouts (e.g. MDX content pages) that
 * don't pass through the set:html pipeline but must render the same chrome.
 * The caller is responsible for date-stamping the ribbon's __UPDATED_DATE__.
 */
export function complianceRibbonMarkup(): string {
  return RIBBON;
}

export function faviconMarkup(): string {
  return FAVICONS;
}

export function googleAnalyticsMarkup(): string {
  return GOOGLE_ANALYTICS;
}
