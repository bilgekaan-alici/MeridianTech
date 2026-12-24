import { describe, expect, it } from "vitest";
import { buildDemoWorkspace } from "./demo";

describe("demo workspace", () => {
  for (const asOf of ["2026-06-30", "2026-12-18", "2027-03-01"]) {
    it(`books every line in an account of its own currency and keeps every account positive (${asOf})`, () => {
      const ws = buildDemoWorkspace(asOf);
      for (const a of ws.accounts) {
        let bal = a.openingBalanceMinor;
        const lines = ws.transactions.filter((t) => t.accountId === a.id).sort((x, y) => x.bookedOn.localeCompare(y.bookedOn));
        for (const t of lines) {
          expect(t.currency, `${t.id} in ${a.id}`).toBe(a.currency);
          bal += t.direction === "inflow" ? t.amountMinor : -t.amountMinor;
          expect(bal, `${a.id} on ${t.bookedOn}`).toBeGreaterThan(0);
        }
      }
    });
  }
});
