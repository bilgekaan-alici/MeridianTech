import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as XLSX from "xlsx";
import { addInvoice, day, records, mails, newUser, owner, signIn, t } from "./helpers";

test("Excel import: good rows are saved, bad and repeated rows are named", async ({ page }) => {
  const user = await owner(page, "xlsx", "Excel Deneme A.Ş.");
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["fatura no", "müşteri", "düzenleme tarihi", "vade tarihi", "toplam", "kdv", "para birimi", "ödenen tutar", "ödeme tarihi"],
    ["X-1", "Ege Lojistik", "01.11.2026", "01.12.2026", "12.500,50", "2.083,42", "TRY", "", ""],
    ["X-2", "Marmara Perakende", "15.10.2026", "14.11.2026", 60000, 10000, "TRY", 60000, "20.11.2026"],
    ["X-3", "Hatalı Tarih", "31.02.2026", "01.12.2026", "100,00", "", "TRY", "", ""],
    ["X-4", "Bilinmeyen Para", "01.11.2026", "01.12.2026", "100,00", "", "XYZ", "", ""],
    ["X-1", "Ege Lojistik", "01.11.2026", "01.12.2026", "12.500,50", "2.083,42", "TRY", "", ""],
  ]), "Faturalar");
  await page.goto("/app/imports");
  await page.getByRole("button", { name: t.imp.modes.receivable }).click();
  await page.locator("input[type=file]").setInputFiles({ name: "faturalar.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer });
  await expect(page.getByText(`2 ${t.imp.valid} · 2 ${t.imp.invalid} · 1 ${t.imp.dupes}`)).toBeVisible();
  // Each reason stands at its row, and once more in the file check.
  await expect(page.getByText(/geçersiz fatura tarihi/)).toHaveCount(2);
  await expect(page.getByText(/geçersiz fatura tarihi/).last()).toBeVisible();
  await expect(page.getByText(/desteklenmeyen para birimi: XYZ/)).toHaveCount(2);
  await expect(page.getByText(/desteklenmeyen para birimi: XYZ/).last()).toBeVisible();
  await page.getByRole("button", { name: `${t.imp.commit} (2)` }).click();
  await expect(page.getByText(new RegExp(`2 ${t.imp.committed}`))).toBeVisible();
  const sb = records(user);
  expect((await sb.from("invoices").select("number, total_minor, tax_minor, status").order("number")).data).toEqual([
    { number: "X-1", total_minor: 1_250_050, tax_minor: 208_342, status: "open" }, { number: "X-2", total_minor: 6_000_000, tax_minor: 1_000_000, status: "paid" }]);
  expect((await sb.from("payments").select("amount_minor, paid_on")).data).toEqual([{ amount_minor: 6_000_000, paid_on: "2026-11-20" }]);
});

test("a list as accounting programs export it: title rows, capitals, item lines, remaining amounts, cancelled", async ({ page }) => {
  const user = await owner(page, "program", "Program Deneme A.Ş.");
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["Program Deneme A.Ş."], ["SATIŞ FATURALARI"], [],
    ["FATURA NUMARASI", "MÜŞTERİ ÜNVANI *", "DÜZENLEME TARİHİ", "VADE TARİHİ", "ÜRÜN", "TOPLAM KDV", "GENEL TOPLAM", "KALAN TUTAR", "DÖVİZ CİNSİ", "DURUM"],
    ["P-1", "Ege Lojistik", "01.11.2026", "01.12.2026", "Danışmanlık", 200, 1200, 1800, "TL", "Açık"],
    ["P-1", "Ege Lojistik", "01.11.2026", "01.12.2026", "Eğitim", 100, 600, 1800, "TL", "Açık"],
    ["P-2", "Marmara", "01.10.2026", "31.10.2026", "Bakım", 50, 300, 0, "TL", "Ödendi"],
    ["P-3", "Marmara", "02.10.2026", "01.11.2026", "Bakım", 50, 300, 300, "TL", "İptal"],
  ]), "Liste");
  await page.goto("/app/imports");
  await page.getByRole("button", { name: t.imp.modes.receivable }).click();
  await page.locator("input[type=file]").setInputFiles({ name: "liste.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer });
  await expect(page.getByText(t.imp.recognised)).toBeVisible();
  await expect(page.getByText(`0 ${t.imp.valid} · 4 ${t.imp.invalid}`)).toBeVisible();
  await page.getByLabel(t.imp.linesAnswer.sum).check();
  await page.getByLabel(t.imp.paidOnDue).check();
  await expect(page.getByText(`2 ${t.imp.valid} · 1 ${t.imp.invalid}`)).toBeVisible();
  await page.getByRole("button", { name: `${t.imp.commit} (2)` }).click();
  await expect(page.getByText(new RegExp(`2 ${t.imp.committed}`))).toBeVisible();
  const sb = records(user);
  expect((await sb.from("invoices").select("number, total_minor, tax_minor, currency, status").order("number")).data).toEqual([
    { number: "P-1", total_minor: 180_000, tax_minor: 30_000, currency: "TRY", status: "open" }, { number: "P-2", total_minor: 30_000, tax_minor: 5_000, currency: "TRY", status: "paid" }]);
  expect((await sb.from("payments").select("amount_minor, paid_on")).data).toEqual([{ amount_minor: 30_000, paid_on: "2026-10-31" }]);
});

test("e-Fatura XML becomes an invoice only after confirmation", async ({ page }) => {
  const user = await owner(page, "xml", "Deneme Lojistik Ltd. Şti.");
  await page.goto("/app/documents");
  await page.locator("input[type=file]").setInputFiles({ name: "e-fatura.xml", mimeType: "text/xml", buffer: readFileSync("../samples/ornek-e-fatura.xml") });
  await page.getByRole("link", { name: new RegExp(t.docs.review) }).first().click({ timeout: 30_000 });
  await page.waitForURL(/documents\/[0-9a-f-]{36}/);
  await expect(page.getByText("ORN2026000000042").first()).toBeVisible();
  const sb = records(user);
  expect((await sb.from("invoices").select("id")).data).toEqual([]);
  await page.locator("input[name=kind-choice]").nth(1).check();
  await page.getByRole("button", { name: t.docs.confirm, exact: true }).click();
  await expect.poll(async () => (await sb.from("invoices").select("number, kind, total_minor, tax_minor, currency, due_date")).data)
    .toEqual([{ number: "ORN2026000000042", kind: "payable", total_minor: 2_700_000, tax_minor: 450_000, currency: "TRY", due_date: "2026-12-20" }]);
});

test("two companies of one person: switching changes every record, and nothing mixes", async ({ page }) => {
  const user = await owner(page, "switch", "Birinci Şirket");
  await addInvoice(page, { number: "B-1", party: "Müşteri", total: "100,00" });
  await page.goto("/onboarding");
  await page.locator("input[name=name]").fill("İkinci Şirket");
  await page.locator("input[name=countries][value=TR]").check();
  await page.getByRole("button", { name: t.onb.next }).click();
  await page.waitForURL("**/app/imports");
  const choose = async (name: string) => {
    await page.getByLabel(t.team.switchOrg).selectOption({ label: name });
    await expect(page.locator("aside").getByText(name)).toBeVisible();
    await page.goto("/app/invoices?status=all");
  };
  await choose("İkinci Şirket");
  await expect(page.getByRole("row").filter({ hasText: "B-1" })).toHaveCount(0);
  await addInvoice(page, { number: "I-1", party: "Müşteri", total: "200,00" });
  await choose("Birinci Şirket");
  await expect(page.getByRole("row").filter({ hasText: "B-1" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "I-1" })).toHaveCount(0);
  const sb = records(user);
  expect(new Set((await sb.from("invoices").select("organization_id")).data!.map((x) => x.organization_id)).size).toBe(2);
});

test("invitation and payment reminder by e-mail, sent only after approval (local mail server)", async ({ page, browser }) => {
  const user = await owner(page, "mail", "Posta Deneme A.Ş.");
  const guest = await newUser("guest");
  await page.goto("/app/team");
  await page.locator("input[name=email]").fill(guest.email);
  await page.getByRole("button", { name: t.team.sendInvite }).click();
  await expect(page.getByText(t.mail.inviteSent)).toBeVisible();
  const [invite] = await mails(guest.email);
  expect(invite.subject).toContain("Posta Deneme A.Ş.");
  const link = /http:\/\/localhost:3212\/invite\/[0-9a-f]{64}/.exec(invite.text)![0];
  const ctx = await browser.newContext({ baseURL: "http://localhost:3212" });
  const p = await ctx.newPage();
  await signIn(p, guest, new URL(link).pathname);
  await p.getByRole("button", { name: t.team.acceptButton }).click();
  await p.waitForURL("**/app**");
  await ctx.close();

  await addInvoice(page, { number: "M-1", party: "Borçlu Müşteri", total: "5.000,00", issue: day(-50), due: day(-20) });
  await page.goto("/app/collections");
  await page.getByRole("button", { name: t.mail.open }).click();
  const to = `musteri-${user.id.slice(0, 8)}@example.test`;
  await page.getByLabel(t.mail.to, { exact: true }).fill(to);
  await page.getByRole("button", { name: t.mail.preview }).click();
  await expect(page.getByRole("button", { name: t.mail.send })).toBeDisabled(); // not before the box is ticked
  expect(await mails(to)).toEqual([]);
  await page.locator("input[name=approved]").check();
  await page.getByRole("button", { name: t.mail.send }).click();
  await expect(page.getByText(t.mail.msg.sent)).toBeVisible();
  const sent = await mails(to);
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toContain("M-1");
  expect(sent[0].replyTo).toContain(user.email);
  const sb = records(user);
  expect((await sb.from("email_messages").select("kind, status").eq("kind", "collection")).data).toEqual([{ kind: "collection", status: "accepted" }]);
});

test("local AI (a stub, not a model): permission, checked answer, invented number removed, missing model explained", async ({ page }) => {
  const user = await owner(page, "ai", "Yapay Deneme A.Ş.");
  await addInvoice(page, { number: "Y-1", party: "Geciken Müşteri", total: "90.000,00", issue: day(-70), due: day(-40) });
  const sb = records(user);
  await page.goto("/app/agents");
  await page.getByRole("button", { name: t.agents.run, exact: true }).first().click();
  await expect(page.getByText(t.ai.state.disabled)).toBeVisible(); // off until an owner allows it
  expect((await sb.from("ai_usage").select("id")).data).toEqual([]);

  await page.goto("/app/settings");
  await expect(page.getByText(t.ai.consentLocal)).toBeVisible();
  await page.getByRole("button", { name: t.ai.turnOn }).click();
  await expect(page.getByRole("button", { name: t.ai.turnOff })).toBeVisible();

  await page.goto("/app/agents");
  await page.locator("textarea").first().fill("Nakit durumumuz nasıl?");
  await page.getByRole("button", { name: t.agents.run, exact: true }).first().click();
  await expect(page.getByText(/^LLM\s*stub-test:1b$/)).toBeVisible();
  await expect(page.getByText(t.ai.dropped.replace("{n}", "1"))).toBeVisible();
  await expect(page.getByText("987654321")).toHaveCount(0);
  const row = (await sb.from("ai_usage").select("*")).data!;
  expect(row).toHaveLength(1);
  expect(row[0]).toMatchObject({ provider: "ollama", model: "stub-test:1b", status: "ok", input_tokens: 100, output_tokens: 20 });

  await page.locator("textarea").first().fill("MODEL-YOK");
  await page.getByRole("button", { name: t.agents.run, exact: true }).first().click();
  await expect(page.getByText(t.ai.state.no_model)).toBeVisible(); // the template is shown, not an invented answer
});

test("a report prints to a PDF with the company's own figures", async ({ page }) => {
  await owner(page, "report", "Rapor Deneme AS");
  await addInvoice(page, { number: "R-1", party: "Geciken", total: "90.000,00", issue: day(-70), due: day(-40) });
  await page.goto("/app/reports/receivables");
  await expect(page.getByText("R-1").first()).toBeVisible();
  const pdf = await page.pdf({ format: "A4", printBackground: true });
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({ data: new Uint8Array(pdf) }).promise;
  let text = "";
  for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((x) => ("str" in x ? x.str : "")).join(" ");
  expect(text).toContain("Rapor Deneme AS");
  expect(text).toContain("R-1");
  expect(text).toContain("90.000");
  expect(text).not.toContain(t.common.print);
});

test("markets: menu item, calculated gram price, and a failing source is named (stand-in prices)", async ({ page }) => {
  await owner(page, "market", "Piyasa Deneme A.Ş.");
  await page.goto("/app");
  await page.getByText(t.nav.groupAdvanced, { exact: true }).first().click();
  await page.getByRole("link", { name: t.nav.markets }).click();
  await expect(page.getByRole("heading", { name: t.nav.markets, level: 1 })).toBeVisible();
  const btc = page.getByRole("row", { name: /Bitcoin/ });
  await expect(btc).toContainText("$40.000,00");
  await expect(btc).toContainText("₺2.000.000,00");
  await expect(page.getByRole("row", { name: /EUR/ })).toContainText("₺62,5000");
  // Silver does not answer, so no metal price is shown.
  await expect(page.getByText(t.markets.down)).toBeVisible();
});
