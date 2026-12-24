import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Invoice, Workspace } from "@/lib/finance/types";
import { dictionaries } from "@/lib/i18n/dictionaries";

const state = vi.hoisted(() => ({ ws: null as unknown }));
vi.mock("@/lib/data/provider", () => ({ getWorkspace: async () => state.ws }));
vi.mock("@/lib/i18n/server", () => ({ getDict: async () => ({ t: dictionaries.tr, locale: "tr" }) }));
vi.mock("@/lib/actions/finance", () => ({ createInvoice: vi.fn(), recordPayment: vi.fn(), saveAccount: vi.fn(), voidInvoice: vi.fn(), reversePayment: vi.fn() }));
import InvoicesPage from "./page";

const inv = (id: string, o: Partial<Invoice> = {}): Invoice => ({
  id, kind: "payable", number: id, customerId: null, supplierId: "s", issueDate: "2026-11-20", dueDate: "2026-12-20",
  currency: "TRY", subtotalMinor: 10000, taxMinor: 0, totalMinor: 10000, status: "open", ...o,
});
const ws = (role: string): Workspace => ({
  organization: { id: "o", name: "Acme", baseCurrency: "TRY", isDemo: false, role }, asOf: "2026-12-14", accounts: [], transactions: [], customers: [], rates: [],
  suppliers: [{ id: "s", name: "Tedarikçi", country: null, defaultCurrency: null, paymentTermsDays: 30 }],
  invoices: [inv("ACIK"), inv("KISMI", { status: "partially_paid" }), inv("IPTAL", { status: "void", voidedAt: "2026-12-14T10:00:00Z", voidReason: "yanlış taraf" })],
  payments: [{ id: "p", invoiceId: "KISMI", paidOn: "2026-12-01", amountMinor: 4000, currency: "TRY" }],
});
const render = async (status: string) => renderToStaticMarkup(await InvoicesPage({ searchParams: Promise.resolve({ kind: "payable", status }) }));
const row = (html: string, number: string) => html.split("<tr").find((r) => r.includes(`>${number}<`)) ?? "";

describe("invoices page", () => {
  beforeEach(() => { state.ws = ws("owner"); });

  it("shows a voided invoice as void with its reason, never as paid", async () => {
    const r = row(await render("all"), "IPTAL");
    expect(r).toContain("İptal");
    expect(r).toContain("yanlış taraf");
    expect(r).not.toContain("Ödendi");
    expect(r).not.toContain("Ödeme kaydet");
    expect(r).not.toContain("İptal et");
  });

  it("offers void only for invoices without payments", async () => {
    const html = await render("all");
    expect(row(html, "ACIK")).toContain("İptal et");
    expect(row(html, "KISMI")).toContain("Ödeme kaydet");
    expect(row(html, "KISMI")).not.toContain("İptal et");
  });

  it("hides voided invoices from the open tab but says they exist", async () => {
    const html = await render("open");
    expect(row(html, "IPTAL")).toBe("");
    expect(html).toContain("1 iptal edilmiş fatura");
  });

  it("lists payments, counting reversed ones apart, and lets a fully reversed invoice be voided", async () => {
    const w = ws("owner");
    w.invoices.push(inv("GERI", { status: "open" }));
    w.reversedPayments = [{ id: "r", invoiceId: "GERI", paidOn: "2026-12-02", amountMinor: 10000, currency: "TRY", reversedAt: "2026-12-10T09:00:00Z", reversalReason: "yanlış fatura" }];
    state.ws = w;
    const html = await render("all");
    expect(row(html, "KISMI")).toContain("Ödemeler (1)");
    expect(row(html, "GERI")).toContain("Ödemeler (0 + 1 geri alındı)");
    expect(row(html, "GERI")).toContain("İptal et");
    expect(row(html, "GERI")).toContain("Ödeme kaydet");
  });

  it("offers no void action to read-only roles", async () => {
    state.ws = ws("viewer");
    expect(await render("all")).not.toContain("İptal et");
  });
});
