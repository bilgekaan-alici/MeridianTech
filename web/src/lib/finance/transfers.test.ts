import { describe, expect, it } from "vitest";
import { buildDemoWorkspace } from "../data/demo";
import { makeCtx, monthlyFlows } from "./engine";
import { cashStatement } from "../reports/data";
import { ownTransfers } from "./transfers";
import { project } from "./twin";
import type { Transaction, Workspace } from "./types";

const demo = buildDemoWorkspace("2026-12-22"), cur = demo.organization.baseCurrency;
const tx = (id: string, accountId: string, direction: Transaction["direction"], x: Partial<Transaction> = {}): Transaction => ({ id, accountId, direction, bookedOn: "2026-12-10", amountMinor: 5_000_000, currency: cur, category: "uncategorized", counterparty: null, description: null, customerId: null, supplierId: null, source: "import", ...x });
const ids = (...transactions: Transaction[]) => [...ownTransfers({ ...demo, transactions })].sort();

describe("transfers between own accounts", () => {
  it("finds both sides when one of them says so", () => {
    expect(ids(tx("o", "a", "outflow", { description: "VİRMAN Ziraat" }), tx("i", "b", "inflow", { bookedOn: "2026-12-11" }))).toEqual(["i", "o"]);
    expect(ids(tx("o", "a", "outflow", { category: "transfer" }), tx("i", "b", "inflow"))).toEqual(["i", "o"]);
    expect(ids(tx("o", "a", "outflow"), tx("i", "b", "inflow", { counterparty: demo.organization.name.toUpperCase() }))).toEqual(["i", "o"]);
  });
  it("leaves equal amounts without a reason, one account, a missing side, a customer and distant days alone", () => {
    const o = tx("o", "a", "outflow", { description: "virman" });
    expect(ids(tx("o", "a", "outflow"), tx("i", "b", "inflow"))).toEqual([]);
    expect(ids(o, tx("i", "a", "inflow"))).toEqual([]);
    expect(ids(o)).toEqual([]);
    expect(ids(o, tx("i", "b", "inflow", { customerId: "c" }))).toEqual([]);
    expect(ids(o, tx("i", "b", "inflow", { bookedOn: "2026-12-14" }))).toEqual([]);
  });
  it("uses each line once", () => {
    const o = (id: string) => tx(id, "a", "outflow", { description: "virman" });
    expect(ids(o("o1"), o("o2"), tx("i", "b", "inflow"))).toEqual(["i", "o1"]);
  });
  it("puts both sides under transfers in the cash report", () => {
    const st = cashStatement({ ...demo, transactions: [tx("o", "a", "outflow", { description: "virman" }), tx("i", "b", "inflow")] }, "2026-12-01", "2026-12-22");
    expect(st.sections.filter((s) => s.lines.length).map((s) => [s.cls, s.inflowMinor, s.outflowMinor])).toEqual([["transfer", 5_000_000, 5_000_000]]);
  });
  it("changes neither the monthly figures nor the forecast", () => {
    const acc = demo.accounts.filter((a) => a.currency === cur)[0].id;
    const more: Workspace = { ...demo, transactions: [...demo.transactions, tx("o", acc, "outflow", { description: "virman" }), tx("i", "second", "inflow")] };
    expect(monthlyFlows(makeCtx(more), 3)).toEqual(monthlyFlows(makeCtx(demo), 3));
    const flows = (w: Workspace) => project(w).weeks.map((x) => [x.inflow, x.outflow]);
    expect(flows(more)).toEqual(flows(demo));
  });
});
