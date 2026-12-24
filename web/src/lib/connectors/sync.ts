/**
 * The rules every live connection has to follow, written before the first one exists. A provider adapter only reads pages and
 * translates errors; everything that protects the records is here: checking, duplicates, retries, resuming, and an account of each run.
 * No provider uses this yet. How access keys would be stored is described in docs/INTEGRATIONS.md and is not built.
 */
import { z } from "zod";
import { isValidISODate } from "../finance/dates";
import { CURRENCIES } from "../finance/types";

const day = z.string().refine(isValidISODate, "date");
/** The common form of an invoice, whatever the provider calls its fields. Amounts are whole minor units. */
export const RemoteInvoice = z.object({
  externalId: z.string().min(1).max(100), kind: z.enum(["receivable", "payable"]), number: z.string().min(1).max(60), party: z.string().min(1).max(200),
  issueDate: day, dueDate: day, currency: z.enum(CURRENCIES), totalMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).refine((i) => i.dueDate >= i.issueDate, { path: ["dueDate"], message: "before_issue" });
export type RemoteInvoice = z.infer<typeof RemoteInvoice>;

/** `auth`: the person must give permission again. `temporary`: worth trying again. `refused`: it is not. */
export class ConnectorError extends Error {
  constructor(readonly kind: "auth" | "temporary" | "refused", readonly retryAfterMs?: number) { super(kind); }
}
export interface Connector { key: string; page(cursor: string | null): Promise<{ items: unknown[]; next: string | null }> }
/** `save` must treat (provider, externalId) as unique and store the page and its cursor in one transaction. */
export interface SyncStore { cursor(): Promise<string | null>; save(items: RemoteInvoice[], next: string | null): Promise<{ added: number; changed: number; same: number }> }

export interface SyncReport {
  status: "ok" | "partial" | "reauthorize" | "failed"; pages: number; read: number; added: number; changed: number; same: number; duplicates: number;
  /** Position in the whole run and field names only: no names or amounts go into a log. */
  invalid: { at: number; fields: string[] }[];
}

const ATTEMPTS = 3, MAX_PAGES = 500, MAX_WAIT_MS = 30_000;

export async function runSync(c: Connector, store: SyncStore, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<SyncReport> {
  const r: SyncReport = { status: "ok", pages: 0, read: 0, added: 0, changed: 0, same: 0, duplicates: 0, invalid: [] };
  const seen = new Set<string>();
  let cursor = await store.cursor();
  for (;;) {
    let page: Awaited<ReturnType<Connector["page"]>> | null = null;
    for (let attempt = 1; !page; attempt++) {
      try {
        page = await c.page(cursor);
      } catch (e) {
        const x = e instanceof ConnectorError ? e : new ConnectorError("temporary");
        if (x.kind === "auth") return { ...r, status: "reauthorize" };
        if (x.kind === "refused" || attempt >= ATTEMPTS) return { ...r, status: r.pages ? "partial" : "failed" }; // stored pages stay; the next run continues after them
        await sleep(Math.min(x.retryAfterMs ?? 1000 * 2 ** attempt, MAX_WAIT_MS));
      }
    }
    const good: RemoteInvoice[] = [];
    for (const item of page.items) {
      const p = RemoteInvoice.safeParse(item);
      if (!p.success) { r.invalid.push({ at: r.read, fields: [...new Set(p.error.issues.map((i) => i.path.join(".")))] }); r.read++; continue; }
      r.read++;
      if (seen.has(p.data.externalId)) { r.duplicates++; continue; }
      seen.add(p.data.externalId);
      good.push(p.data);
    }
    const s = await store.save(good, page.next);
    r.added += s.added; r.changed += s.changed; r.same += s.same; r.pages++;
    // A provider that repeats its cursor, or never ends, must not keep us here.
    if (page.next === null) return r.invalid.length ? { ...r, status: "partial" } : r;
    if (page.next === cursor || r.pages >= MAX_PAGES) return { ...r, status: "partial" };
    cursor = page.next;
  }
}
