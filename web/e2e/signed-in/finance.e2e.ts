import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { addInvoice, day, records, msg, owner, t } from "./helpers";

test("bank import, invoice, match, reversal and void are saved correctly", async ({ page }) => {
  const user = await owner(page, "ledger", "Deneme Ticaret A.Ş.");
  const csv = `date,amount,currency,counterparty,description,category\n${day(-5)},-1250.00,TRY,Kırtasiye Ltd,Ofis gideri,other\n${day(-3)},60000.00,TRY,Marmara Perakende,S-2026-102 fatura ödemesi,revenue\n`;
  await page.locator("input[type=file]").setInputFiles({ name: "hareketler.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await page.getByRole("button", { name: `${t.imp.commit} (2)` }).click();
  await expect(page.getByText(new RegExp(`2 ${t.imp.committed}`))).toBeVisible();

  await addInvoice(page, { number: "S-2026-102", party: "Marmara Perakende", total: "60.000,00", tax: "10.000,00", issue: day(-33), due: day(-3) });
  await addInvoice(page, { number: "S-2026-103", party: "Ege Lojistik", total: "12.345,67" });

  await page.goto("/app/reconciliation");
  await page.getByRole("button", { name: t.recon.run }).click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: t.recon.approve }).first().click();
  await expect(page.getByText(t.recon.statuses.approved).first()).toBeVisible();

  const sb = records(user);
  const invoice = async (n: string) => (await sb.from("invoices").select("status, total_minor, tax_minor").eq("number", n).single()).data;
  expect(await invoice("S-2026-102")).toEqual({ status: "paid", total_minor: 6_000_000, tax_minor: 1_000_000 });
  expect(await invoice("S-2026-103")).toMatchObject({ status: "open", total_minor: 1_234_567 });

  await page.goto("/app/invoices?kind=receivable&status=all");
  const paid = page.getByRole("row").filter({ hasText: "S-2026-102" });
  await paid.getByRole("button", { name: new RegExp(t.forms.payments) }).click();
  await paid.getByRole("button", { name: new RegExp(`^${t.forms.reversePayment}`) }).click();
  await paid.locator("input[name=reason]").fill("Yanlış eşleşme");
  await paid.getByRole("button", { name: t.forms.reversalConfirm }).click();
  await expect.poll(async () => (await invoice("S-2026-102"))?.status).toBe("open");

  const other = page.getByRole("row").filter({ hasText: "S-2026-103" });
  await other.getByRole("button", { name: new RegExp(`^${t.forms.voidInvoice}`) }).click();
  await other.locator("input[name=reason]").fill("Hatalı kesildi");
  await other.getByRole("button", { name: t.forms.voidConfirm }).click();
  await expect(other.getByText(t.forms.voided)).toBeVisible();

  // Nothing is deleted: the reversed payment stays with its reason, and records cannot be removed directly.
  const { data: payments } = await sb.from("payments").select("amount_minor, reversal_reason");
  expect(payments).toEqual([{ amount_minor: 6_000_000, reversal_reason: "Yanlış eşleşme" }]);
  await sb.from("transactions").delete().neq("amount_minor", 0);
  expect((await sb.from("transactions").select("id")).data).toHaveLength(2);

  // The same file again adds nothing.
  await page.goto("/app/imports");
  await page.locator("input[type=file]").setInputFiles({ name: "hareketler.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await expect(page.getByRole("button", { name: `${t.imp.commit} (0)` })).toBeDisabled();
});

test("a payment entered by hand, a partial payment and an overpayment", async ({ page }) => {
  const user = await owner(page, "payment", "Ödeme Deneme Ltd");
  await addInvoice(page, { number: "A-1", party: "Kuzey Yapı", total: "1.000,00" });
  const row = page.getByRole("row").filter({ hasText: "A-1" });
  const pay = async (amount: string) => {
    if (!(await row.locator("input[name=amount]").isVisible())) await row.getByRole("button", { name: t.forms.markPaid }).click();
    await row.locator("input[name=amount]").fill(amount);
    await row.getByRole("button", { name: "✓" }).click();
  };
  await pay("1.500,00");
  await expect(row.getByText(msg.overpayment)).toBeVisible();
  await pay("400,00");
  await expect(row.getByText(/₺600\b/).first()).toBeVisible();
  const sb = records(user);
  expect((await sb.from("payments").select("amount_minor")).data).toEqual([{ amount_minor: 40_000 }]);
  await pay("600,00"); // without reloading the page
  await expect.poll(async () => (await sb.from("invoices").select("status").single()).data?.status).toBe("paid");
});

test("risk scan, forecast snapshot, scenario and CFO agent work on real records", async ({ page }) => {
  const user = await owner(page, "intel", "Analiz Deneme A.Ş.");
  await addInvoice(page, { number: "G-1", party: "Geciken Müşteri", total: "250.000,00", issue: day(-120), due: day(-90) });

  await page.goto("/app/risks");
  await page.getByRole("button", { name: t.intel.runScan }).click();
  await expect(page.getByText(t.intel.statuses.open).first()).toBeVisible();
  await page.locator("main summary").first().click();
  const review = page.getByRole("button", { name: t.intel.review, exact: true }).first();
  await review.click();
  await page.locator("select[name=status]").selectOption("acknowledged");
  await page.locator("input[name=note]").fill("Müşteri arandı");
  await page.getByRole("button", { name: t.common.save, exact: true }).click();
  const sb = records(user);
  await expect.poll(async () => (await sb.from("risk_events").select("id").eq("status", "acknowledged")).data?.length).toBe(1);

  await page.goto("/app/twin");
  await page.locator("input[name=label]").fill("Yıl sonu");
  await page.getByRole("button", { name: t.intel.saveSnapshot }).click();
  await expect(page.getByText(/Yıl sonu ·/)).toBeVisible();

  await page.goto("/app/scenarios");
  await page.getByRole("button", { name: t.twin.pessimistic }).click();
  await page.locator("input[name=name]").fill("Kötü senaryo");
  await page.getByRole("button", { name: t.common.save, exact: true }).click();
  await expect(page.getByText(`${t.intel.savedScenarios} (1)`)).toBeVisible();

  await page.goto("/app/agents");
  await page.getByRole("button", { name: t.agents.run, exact: true }).first().click();
  await expect.poll(async () => (await sb.from("audit_logs").select("id").eq("action", "agent.run")).data?.length, { timeout: 30_000 }).toBe(1);
});

test("every page works for a signed-in company, without errors or accessibility problems", async ({ page }) => {
  test.setTimeout(180_000);
  await owner(page, "pages", "Çok Uzun Adlı Deneme Dış Ticaret ve Sanayi Limited Şirketi");
  await addInvoice(page, { number: "P-1", party: "Geciken Müşteri", total: "90.000,00", issue: day(-70), due: day(-40) });
  await addInvoice(page, { number: "P-2", party: "Tedarikçi", total: "45.000,00", due: day(10) }, "payable");
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${page.url()}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
  const paths = ["", "/agents", "/billing", "/cash-flow", "/collections", "/customers", "/documents", "/evidence?id=forecast", "/imports", "/invoices", "/models", "/reconciliation", "/reports", "/risks",
    "/scenarios", "/settings", "/suppliers", "/team", "/transactions", "/twin", ...["weekly", "monthly", "cash-flow", "receivables", "risk", "board"].map((k) => `/reports/${k}`)];
  await page.setViewportSize({ width: 375, height: 812 });
  for (const p of paths) {
    const res = await page.goto(`/app${p}`, { waitUntil: "load" });
    expect.soft(res?.status(), p).toBe(200);
    await expect.soft(page.getByText(/kurgusal/i), `${p} shows demo data`).toHaveCount(0);
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${p} scrolls sideways`).toBeLessThanOrEqual(0);
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect.soft(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes[0].target.join(" ")}`), p).toEqual([]);
  }
  expect(errors).toEqual([]);
});

test("an unknown amount format is refused, not guessed", async ({ page }) => {
  const user = await owner(page, "amount", "Tutar Deneme Ltd");
  await page.goto("/app/invoices");
  await page.locator("input[name=number]").fill("X-1");
  await page.locator("input[name=party]").fill("Biri");
  await page.locator("input[name=total]").fill("12,34,56");
  await page.getByRole("button", { name: t.forms.saveInvoice }).click();
  await expect(page.locator("form p.text-neg")).toBeVisible();
  expect((await (records(user)).from("invoices").select("id")).data).toEqual([]);
});
