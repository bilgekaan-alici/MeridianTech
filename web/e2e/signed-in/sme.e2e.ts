import { expect, test } from "@playwright/test";
import { day, msg, owner, records, t, textPdf } from "./helpers";

/** An invented Turkish company with the untidy records that small companies have. Everything is read back from the database. */
const l = t.loop, x = t.hard.check, VKN = { ege: "1234567890", marmara: "9876543217", other: "0010010010" };
const tr = (offset: number) => day(offset).split("-").reverse().join(".");
const csv = (text: string, name: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text, "utf8") });

test("untidy records of a small company: import, evidence, dispute, promise, payment, and the forecast against what happened", async ({ page }) => {
  test.setTimeout(240_000);
  const user = await owner(page, "sme", "Karışık Kayıt Deneme A.Ş."), sb = records(user);
  const list = `Uydurma Program - Satış Faturaları;;;;;;;;;
Fatura No;Müşteri;VKN;Fatura Tarihi;Vade Tarihi;Genel Toplam;Para Birimi;Ödenen;Ödeme Tarihi;Durum
K-1;Ege Lojistik A.Ş.;${VKN.ege};${tr(-75)};${tr(-45)};120.000,00;TRY;;;Ödenecek
K-2;EGE LOJİSTİK A.Ş;${VKN.ege};${tr(-40)};${tr(-10)};60.000,00;TRY;20.000,00;${tr(-5)};Ödenecek
K-3;Marmara Perakende;${VKN.marmara};${tr(-50)};${tr(-20)};45.000,00;TRY;;;Ödenecek
K-4;Berlin Handel GmbH;;${tr(-20)};${tr(10)};3.500,00;EUR;;;Ödenecek
K-5;Deniz Gıda;1111111111;${tr(-15)};${tr(15)};18.250,50;TRY;;;Ödenecek
K-6;Marmara Perakende;${VKN.marmara};${tr(-9)};${tr(21)};9.000,00;TRY;;;İptal
K-1;Ege Lojistik A.Ş.;${VKN.ege};${tr(-75)};${tr(-45)};120.000,00;TRY;;;Ödenecek
K-7;Deniz Gıda;;31.02.2026;${tr(15)};700,00;TRY;;;Ödenecek
`;
  // 1. Before anything is saved, the check says what every row becomes and why.
  await page.getByRole("button", { name: t.imp.modes.receivable }).click();
  await page.locator("input[type=file]").setInputFiles(csv(list, "satislar.csv"));
  const check = page.locator("section, div").filter({ has: page.getByRole("heading", { name: x.title, exact: true }) }).last();
  await expect(page.getByText(`5 ${x.outcomes.accepted}`)).toBeVisible();
  await expect(page.getByText(`2 ${x.outcomes.rejected}`)).toBeVisible();
  await expect(page.getByText(`1 ${x.outcomes.repeated}`)).toBeVisible();
  await page.getByText(x.more, { exact: true }).click();
  await expect(check.getByText(x.assumptions.tax_id_left_out).first()).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: x.csv }).click();
  const report = (await (await download).createReadStream()).setEncoding("utf8"); let text = ""; for await (const c of report) text += c;
  expect(text).not.toMatch(/Ege|Marmara|120\.000|1234567890/);
  expect(text.trim().split("\n")).toHaveLength(9);
  expect((await sb.from("invoices").select("id")).data).toEqual([]);
  await page.getByRole("button", { name: `${t.imp.commit} (5)` }).click();
  await expect(page.getByText(new RegExp(`5 ${t.imp.committed}`))).toBeVisible();
  expect((await sb.from("customers").select("name, tax_id").order("name")).data).toEqual([{ name: "Berlin Handel GmbH", tax_id: null }, { name: "Deniz Gıda", tax_id: null }, { name: "Ege Lojistik A.Ş.", tax_id: VKN.ege }, { name: "Marmara Perakende", tax_id: VKN.marmara }]);
  expect((await sb.from("invoices").select("number, status, currency, total_minor").order("number")).data).toEqual([["K-1", "open", "TRY", 12_000_000], ["K-2", "partially_paid", "TRY", 6_000_000], ["K-3", "open", "TRY", 4_500_000], ["K-4", "open", "EUR", 350_000], ["K-5", "open", "TRY", 1_825_050]].map(([number, status, currency, total_minor]) => ({ number, status, currency, total_minor })));

  // 2. The same file again adds nothing. The same name with another tax number does not join the saved company.
  await page.goto("/app/imports");
  await page.getByRole("button", { name: t.imp.modes.receivable }).click();
  await page.locator("input[type=file]").setInputFiles(csv(list, "satislar.csv"));
  await expect(page.getByRole("button", { name: `${t.imp.commit} (0)` })).toBeDisabled();
  await page.locator("input[type=file]").setInputFiles(csv(`Fatura No;Müşteri;VKN;Fatura Tarihi;Genel Toplam\nZ-1;Marmara Perakende;${VKN.other};${tr(-3)};500,00\nZ-2;Yeni Müşteri;;${tr(-3)};500,00\n`, "ikinci.csv"));
  await page.getByRole("button", { name: `${t.imp.commit} (2)` }).click();
  await expect(page.getByText(new RegExp(`${x.held} Z-1`))).toBeVisible();
  expect((await sb.from("invoices").select("number").like("number", "Z-%")).data).toEqual([{ number: "Z-2" }]);

  // 3. Bank records; the payment is matched by a person.
  await page.goto("/app/imports");
  const weeks = Array.from({ length: 16 }, (_, i) => `${tr(-112 + i * 7)};-3.000,00;TRY;Kira Ltd;Haftalık gider`);
  await page.locator("input[type=file]").setInputFiles(csv(`Tarih;Tutar;Para Birimi;Karşı Taraf;Açıklama\n${weeks.join("\n")}\n${tr(-2)};45.000,00;TRY;Marmara Perakende;K-3 ödemesi\n`, "banka.csv"));
  await page.getByRole("button", { name: `${t.imp.commit} (17)` }).click();
  await expect(page.getByText(new RegExp(`17 ${t.imp.committed}`))).toBeVisible();
  await page.goto("/app/reconciliation");
  await page.getByRole("button", { name: t.recon.run }).click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: t.recon.approve }).first().click();
  await expect.poll(async () => (await sb.from("invoices").select("status").eq("number", "K-3").single()).data?.status).toBe("paid");

  // 4. A promise for both invoices of one customer, saved in a forecast that knows promises.
  const id = async (name: string) => (await sb.from("customers").select("id").eq("name", name).single()).data!.id as string, ege = `/app/customers/${await id("Ege Lojistik A.Ş.")}`;
  await page.goto(ege);
  await page.getByRole("button", { name: l.act.promise, exact: true }).first().click();
  await page.locator("input[name=date]").fill(day(2));
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
  await expect(page.getByText(l.msg.promised)).toBeVisible();
  await page.goto("/app/twin");
  await expect(page.getByText(t.hard.sure.kinds.promised)).toBeVisible();
  await page.locator("select[name=method]").selectOption("promises");
  await page.getByRole("button", { name: t.intel.saveSnapshot }).click();
  await expect.poll(async () => (await sb.from("forecast_invoice_expectations").select("basis").eq("basis", "promise")).data?.length).toBeGreaterThan(0);
  const saved = (await sb.from("forecast_invoice_expectations").select("*").order("id")).data;

  // 5. A dispute keeps the other customer out of the worklist's reminders.
  await page.goto(`/app/customers/${await id("Deniz Gıda")}`);
  await page.getByRole("button", { name: l.act.dispute }).click();
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
  await expect.poll(async () => (await sb.from("invoice_disputes").select("id")).data?.length).toBe(1);

  // 6. The money comes. The saved forecast is not touched; the record of what was expected is.
  await page.goto("/app/invoices?kind=receivable&status=all");
  const row = page.getByRole("row").filter({ hasText: "K-1" });
  await row.getByRole("button", { name: t.forms.markPaid }).click();
  await row.locator("input[name=amount]").fill("120.000,00");
  await row.getByRole("button", { name: "✓" }).click();
  await expect.poll(async () => (await sb.from("invoices").select("status").eq("number", "K-1").single()).data?.status).toBe("paid");
  expect((await sb.from("forecast_invoice_expectations").select("*").order("id")).data).toEqual(saved);
  expect((await sb.from("payment_promises").select("id")).data!.length).toBeGreaterThan(0);

  // 7. A forecast from eleven weeks ago said 2.000 a week would leave the bank; 3.000 did. The results page finds the difference in the records.
  const monday = new Date(`${day(0)}T00:00:00Z`); monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) - 77);
  const at = (days: number) => new Date(monday.getTime() + days * 86_400_000).toISOString().slice(0, 10), org = (await sb.from("organizations").select("id").single()).data!.id;
  const back = await sb.rpc("save_forecast_snapshot", { p_org: org, p_label: "Geçmişten", p_as_of: at(-1), p_method: "deterministic-13w-v4", p_horizon_days: 91, p_currency: "TRY", p_assumptions: {}, p_opening: 0, p_inputs: {}, p_evidence: [],
    p_weeks: Array.from({ length: 9 }, (_, i) => ({ periodStart: at(i * 7), net: -200_000, balance: 0, inflow: 0, outflow: 200_000 })) });
  expect(back.error).toBeNull();
  await page.goto("/app/results");
  // The row of all weeks: nine weeks, 1.000 off on average, too optimistic by the same amount.
  const all = page.locator("section").filter({ hasText: "deterministic-13w-v4" }).last().getByRole("row").filter({ hasText: t.ready.results.all });
  await expect(all.getByRole("cell")).toContainText([t.ready.results.all, "9", "₺1.000", "%33,3", `+₺1.000 · ${t.ready.results.optimistic}`]);
});

test("a risk finding: comments and decisions are added, the finding itself cannot be changed, and every step has its actor", async ({ page }) => {
  const user = await owner(page, "finding", "Risk Kaydı Deneme A.Ş."), sb = records(user);
  await page.getByRole("button", { name: t.imp.modes.receivable }).click();
  await page.locator("input[type=file]").setInputFiles(csv(`Fatura No;Müşteri;Fatura Tarihi;Vade Tarihi;Genel Toplam\nR-1;Geciken Müşteri;${tr(-120)};${tr(-90)};250.000,00\n`, "f.csv"));
  await page.getByRole("button", { name: `${t.imp.commit} (1)` }).click();
  await expect(page.getByText(new RegExp(`1 ${t.imp.committed}`))).toBeVisible();
  await page.goto("/app/risks");
  await page.getByRole("button", { name: t.intel.runScan }).click();
  await expect.poll(async () => (await sb.from("risk_findings").select("id")).data?.length, { timeout: 20_000 }).toBeGreaterThan(0);
  const before = (await sb.from("risk_findings").select("*").order("id")).data!;
  expect(before.length).toBeGreaterThan(0);
  const review = async (status: string, note: string) => {
    await page.goto("/app/risks");
    await page.locator("main summary").first().click();
    await page.getByRole("button", { name: t.intel.review, exact: true }).first().click();
    await page.locator("select[name=status]").first().selectOption(status);
    await page.locator("input[name=note]").first().fill(note);
    await page.getByRole("button", { name: t.common.save, exact: true }).first().click();
    await expect.poll(async () => (await sb.from("risk_notes").select("id").eq("body", note)).data?.length).toBe(1);
  };
  await review("comment", "Muhasebeye sordum");
  await review("acknowledged", "Müşteri aranacak");
  await page.goto("/app/risks");
  await page.locator("main summary").first().click();
  await page.getByText(/^Geçmiş/).first().click();
  await expect(page.getByText(/Muhasebeye sordum/)).toBeVisible();
  expect((await sb.from("risk_findings").select("*").order("id")).data).toEqual(before);

  // Straight to the database, past the application: nothing can be rewritten, invented or erased.
  for (const table of ["risk_findings", "risk_notes", "audit_logs", "risk_events"]) {
    const at = (await sb.from(table).select("id").limit(1)).data![0];
    await sb.from(table).update({ organization_id: user.id }).eq("id", at.id);
    await sb.from(table).delete().eq("id", at.id);
    expect((await sb.from(table).select("id").eq("id", at.id)).data, table).toHaveLength(1);
  }
  const org = (await sb.from("organizations").select("id").single()).data!.id;
  expect((await sb.from("audit_logs").insert({ organization_id: org, actor_id: user.id, actor_kind: "user", action: "payment.recorded" })).error?.code).toBe("42501"); // not allowed
  const log = (await sb.from("audit_logs").select("actor_id, organization_id").eq("organization_id", org)).data!;
  expect(log.length).toBeGreaterThan(2);
  for (const e of log) expect(e).toEqual({ actor_id: user.id, organization_id: org });
});

test("a document from a company with a known name asks which record it belongs to, and never merges by itself", async ({ page }) => {
  const user = await owner(page, "party", "Kimlik Deneme A.Ş."), sb = records(user);
  await page.getByRole("button", { name: t.imp.modes.payable }).click();
  await page.locator("input[type=file]").setInputFiles(csv(`Fatura No;Tedarikçi;VKN;Fatura Tarihi;Genel Toplam\nT-1;Northwind Supplies Ltd;${VKN.ege};${tr(-30)};100,00\n`, "t.csv"));
  await page.getByRole("button", { name: `${t.imp.commit} (1)` }).click();
  await expect(page.getByText(new RegExp(`1 ${t.imp.committed}`))).toBeVisible();
  const known = (await sb.from("suppliers").select("id, tax_id").single()).data!;
  await page.goto("/app/documents");
  const pdf = textPdf([[40, 50, "INVOICE"], [40, 75, "Northwind Supplies Ltd"], [350, 75, "Invoice No:"], [450, 75, "INV-77"], [350, 90, "Invoice Date:"], [450, 90, "12 March 2026"], [350, 105, "Due Date:"], [450, 105, "11 April 2026"], [370, 300, "Subtotal"], [480, 300, "$100.00"], [370, 315, "VAT (20%)"], [480, 315, "$20.00"], [370, 330, "Total"], [480, 330, "$120.00"]]);
  await page.locator("input[type=file]").setInputFiles({ name: "f.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.getByRole("link", { name: new RegExp(t.docs.review) }).first().click();
  await page.waitForURL(/documents\/[0-9a-f-]{36}/);
  await page.locator("input[name=kind-choice]").nth(1).check();
  await page.locator("input[name=party]").fill("NORTHWIND SUPPLIES LTD.");
  await expect(page.getByText(t.hard.party.ask)).toBeVisible();
  const confirm = page.getByRole("button", { name: t.docs.confirm, exact: true });
  if (await page.locator("input[name=ack]").count()) await page.locator("input[name=ack]").check();
  await confirm.click();
  expect((await sb.from("invoices").select("number")).data).toEqual([{ number: "T-1" }]); // no answer yet, so nothing is saved
  // Another tax number: the known company is no longer offered, and its own number is never overwritten.
  await page.locator("input[name=partyTaxId]").fill(VKN.marmara);
  await expect(page.getByText(new RegExp(t.hard.party.otherNumber))).toBeVisible();
  await expect(page.locator(`input[name=partyChoice][value="${known.id}"]`)).toHaveCount(0);
  await page.locator("input[name=partyTaxId]").fill("");
  await page.locator(`input[name=partyChoice][value="${known.id}"]`).check();
  await confirm.click();
  await expect.poll(async () => (await sb.from("invoices").select("number, supplier_id").eq("number", "INV-77")).data).toEqual([{ number: "INV-77", supplier_id: known.id }]);
  expect((await sb.from("suppliers").select("id, tax_id")).data).toEqual([known]);
  expect(msg.partyDecision).toBeTruthy();
});
