/**
 * Public PG search keys (scale audit S7, 8 Dec 2026). Firestore has no
 * full-text search, and the old search read the first 50 listed PGs of a city
 * and filtered THOSE by name — so with 2,000 PGs in Bengaluru, "Koramangala"
 * found almost nothing. Each property now carries:
 *   - `cityKey`: the city, lower-cased with single spaces (exact match);
 *   - `searchKeys`: every word of name / area / city, plus its prefixes from 2
 *     letters, lower-cased (`array-contains` match — "kora" → "koramangala").
 * Pure, shared by the writers (owners/properties services) and the search.
 */

const MAX_WORD = 15;
const MAX_KEYS = 120;

export function normalizeCityKey(city: unknown): string {
  return typeof city === 'string' ? city.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

/** Lower-case words (letters/digits in any script), 2+ chars, capped length. */
export function searchWords(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  return (text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((w) => w.length >= 2).map((w) => w.slice(0, MAX_WORD));
}

export function buildSearchKeys(p: { pgName?: unknown; area?: unknown; city?: unknown }): string[] {
  const keys = new Set<string>();
  for (const w of [...searchWords(p.pgName), ...searchWords(p.area), ...searchWords(p.city)]) {
    for (let n = 2; n <= w.length; n++) keys.add(w.slice(0, n));
    if (keys.size >= MAX_KEYS) break;
  }
  return Array.from(keys).slice(0, MAX_KEYS);
}

/** Fields to write on a property doc so it is findable. */
export function searchFields(p: { pgName?: unknown; area?: unknown; city?: unknown }) {
  return { cityKey: normalizeCityKey(p.city), searchKeys: buildSearchKeys(p), searchVersion: 1 };
}
