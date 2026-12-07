/**
 * Gated AggregateRating attached to a brand Organization node.
 * Emits only when hasSchemaThreshold(slug) is true (≥10 approved reports).
 */
import { READER_REPORT_AGGREGATES } from '../data/readerReports.generated';
import { brandEntityId } from '../data/brandEntities';
import { hasSchemaThreshold } from './readerReportsDisplay';

const SCHEMA_MIN = 10;

export function aggregateRatingNode(
  avgRating: number,
  count: number,
): Record<string, unknown> | null {
  if (count < SCHEMA_MIN) return null;
  return {
    '@type': 'AggregateRating',
    ratingValue: avgRating,
    bestRating: 5,
    worstRating: 1,
    ratingCount: count,
  };
}

export function attachBrandAggregateRating(
  graph: { '@graph': unknown },
  slug: string,
): void {
  if (!hasSchemaThreshold(slug)) return;
  const agg = READER_REPORT_AGGREGATES[slug];
  if (!agg || agg.avgRating == null) return;
  const node = aggregateRatingNode(agg.avgRating, agg.count);
  if (!node) return;
  const brandId = brandEntityId(slug);
  const nodes = graph['@graph'];
  if (!Array.isArray(nodes)) return;
  const brand = nodes.find(
    (n): n is Record<string, unknown> =>
      !!n && typeof n === 'object' && (n as Record<string, unknown>)['@id'] === brandId,
  );
  if (!brand) return;
  brand.aggregateRating = node;
}
