/**
 * Reads every row of a query, page by page.
 *
 * The Supabase API caps a single response (1,000 rows by default) and truncates
 * silently, whatever `.limit()` asks for. For financial data that would mean
 * wrong totals without any error, so the loader pages until the reported count
 * is reached and fails loudly when it cannot.
 * The query passed in must have a stable, unique order.
 */
export const PAGE_SIZE = 1000;

export interface PageResult<T> { data: T[] | null; error: unknown; count?: number | null }

export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<PageResult<T>>, pageSize = PAGE_SIZE): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const r = await page(rows.length, rows.length + pageSize - 1);
    if (r.error || !r.data) throw Object.assign(new Error("workspace_load_failed"), { code: (r.error as { code?: string } | null)?.code });
    rows.push(...r.data);
    const total = r.count ?? null;
    if (total !== null ? rows.length >= total : r.data.length < pageSize) return rows;
    if (!r.data.length) throw new Error("workspace_load_incomplete"); // rows are missing: never report on partial data
  }
}
