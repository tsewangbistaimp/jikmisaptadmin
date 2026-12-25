// The database returns at most 1,000 rows per request, without a warning.
// Anything that adds up money must load every page first.

const PAGE_ROWS = 1000;

interface Page {
  data: unknown[] | null;
  error: { message: string } | null;
}

/**
 * Loads every row of a query, page by page. Throws if any page fails, so a
 * total is never worked out from half of the rows.
 *
 * `page(from, to)` must return the same query each time with .range(from, to),
 * and the query must end with .order("id") so rows keep one fixed order.
 */
export async function fetchAll<T extends { id: string }>(
  page: (from: number, to: number) => PromiseLike<Page>,
  { max = Infinity }: { max?: number } = {}
): Promise<T[]> {
  // Keyed by id: a row added while loading can push another onto two pages.
  const rows = new Map<string, T>();
  for (let from = 0; from < max; from += PAGE_ROWS) {
    const size = Math.min(PAGE_ROWS, max - from);
    const { data, error } = await page(from, from + size - 1);
    if (error) throw new Error(error.message);
    const list = (data ?? []) as T[];
    for (const row of list) rows.set(row.id, row);
    if (list.length < size) break;
  }
  return Array.from(rows.values());
}
