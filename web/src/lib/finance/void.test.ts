import { describe, expect, it } from "vitest";
import { buildDemoWorkspace } from "../data/demo";
import { prioritizeCollections } from "../collections/priority";
import { emptyHistory, reconcile } from "../reconciliation/matcher";
import { detectRisks } from "../risk/engine";
import { aging, computeKpis, makeCtx, openItems } from "./engine";
import { project } from "./twin";
import type { Invoice, Workspace } from "./types";

/** Everything the product derives from invoices. */
const derived = (w: Workspace) => {
  const ctx = makeCtx(w);
  return {
    kpis: computeKpis(ctx), agingAr: aging(ctx, "receivable"), agingAp: aging(ctx, "payable"),
    openAr: openItems(ctx, "receivable").length, openAp: openItems(ctx, "payable").length,
    forecast: project(w), risks: detectRisks(w), collections: prioritizeCollections(w, 0), matches: reconcile(w, emptyHistory()),
  };
};

describe("voided invoices", () => {
  const base = buildDemoWorkspace("2026-12-09");
  const unpaid = (kind: Invoice["kind"]) => openItems(makeCtx(base), kind).map((x) => x.invoice).find((i) => !base.payments.some((p) => p.invoiceId === i.id))!;

  for (const kind of ["receivable", "payable"] as const) {
    it(`count for nothing: voiding a ${kind} equals never having entered it`, () => {
      const target = unpaid(kind);
      expect(target).toBeDefined();
      const voided = { ...base, invoices: base.invoices.map((i) => (i.id === target.id ? { ...i, status: "void" as const, voidedAt: "2026-12-14T10:00:00Z", voidReason: "test" } : i)) };
      const never = { ...base, invoices: base.invoices.filter((i) => i.id !== target.id) };
      expect(derived(voided)).toEqual(derived(never));
      // and the invoice did matter before it was voided
      expect(derived(voided).forecast).not.toEqual(derived(base).forecast);
    });
  }
});
