/**
 * Read a PNG's real width/height from its IHDR chunk at build time, so
 * schema.org ImageObject entries never carry guessed or hardcoded
 * dimensions. Node-only (build-time / SSR); do not import from client code.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const cache = new Map<string, { width: number; height: number } | null>();

/**
 * @param publicPath Absolute-from-root path as referenced in markup, e.g.
 *   "/images/states/ca.png". Tries `public/` first, then the same relative
 *   path from the repo root (needed before generate:pages copies assets).
 */
export function pngDimensions(publicPath: string): { width: number; height: number } | null {
  if (cache.has(publicPath)) return cache.get(publicPath)!;
  const rel = publicPath.replace(/^\//, '');
  const candidates = [
    join(process.cwd(), 'public', rel),
    join(process.cwd(), rel),
  ];
  for (const abs of candidates) {
    try {
      const buf = readFileSync(abs);
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      const dims = { width, height };
      cache.set(publicPath, dims);
      return dims;
    } catch {
      continue;
    }
  }
  cache.set(publicPath, null);
  return null;
}
