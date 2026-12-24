import { createCanvas } from "@napi-rs/canvas";
import { expect, test } from "@playwright/test";
import { direct, records, newUser, owner, t, textPdf } from "./helpers";

const INVOICE: [number, number, string][] = [
  [40, 50, "INVOICE"], [40, 75, "Northwind Supplies Ltd"], [350, 75, "Invoice No:"], [450, 75, "INV-2026-0042"], [350, 90, "Invoice Date:"], [450, 90, "12 March 2026"], [350, 105, "Due Date:"], [450, 105, "11 April 2026"],
  [40, 140, "Bill To:"], [40, 155, "Acme Trading Inc"], [40, 220, "Description"], [300, 220, "Qty"], [370, 220, "Unit Price"], [480, 220, "Amount"], [40, 240, "Steel brackets"], [300, 240, "10"], [370, 240, "120.00"], [480, 240, "1,200.00"],
  [370, 300, "Subtotal"], [480, 300, "$1,200.00"], [370, 315, "VAT (20%)"], [480, 315, "$240.00"], [370, 330, "Total"], [480, 330, "$1,440.00"],
];

test("a PDF invoice is read, previewed, and becomes an invoice only after confirmation", async ({ page }) => {
  const user = await owner(page, "pdf", "Belge Deneme A.Ş.");
  const sb = records(user);
  await page.goto("/app/documents");
  const file = { name: "fatura.pdf", mimeType: "application/pdf", buffer: textPdf(INVOICE) };
  await page.locator("input[type=file]").setInputFiles(file);
  await expect(page.getByText(new RegExp(`fatura\\.pdf: ${t.docs.uploaded.slice(0, 12)}`))).toBeVisible({ timeout: 30_000 });
  expect((await sb.from("invoices").select("id")).data).toEqual([]);

  await page.getByRole("link", { name: new RegExp(t.docs.review) }).first().click();
  await page.waitForURL(/documents\/[0-9a-f-]{36}/);
  await expect(page.getByText("INV-2026-0042").first()).toBeVisible();
  await page.locator("input[name=kind-choice]").nth(1).check();
  await expect(page.locator("input[name=subtotal]")).toHaveValue("1200.00");
  await page.locator("input[name=party]").fill("Northwind Supplies Ltd");
  await page.locator("input[name=ack]").check();
  await page.getByRole("button", { name: t.docs.confirm, exact: true }).click();
  await expect.poll(async () => (await sb.from("invoices").select("number, kind, total_minor, tax_minor, currency, issue_date, due_date")).data)
    .toEqual([{ number: "INV-2026-0042", kind: "payable", total_minor: 144_000, tax_minor: 24_000, currency: "USD", issue_date: "2026-03-12", due_date: "2026-04-11" }]);

  await page.goto("/app/documents");
  await page.locator("input[type=file]").setInputFiles(file);
  await expect(page.getByText(t.docs.duplicate)).toBeVisible({ timeout: 30_000 });

  // The stored original is private: another signed-in user can neither list nor download it.
  const path = (await sb.from("imported_files").select("storage_path").not("storage_path", "is", null).limit(1).single()).data!.storage_path as string;
  expect((await sb.storage.from("financial-documents").download(path)).error).toBeNull();
  const stranger = await direct(await newUser("stranger"));
  expect((await stranger.storage.from("financial-documents").download(path)).error).not.toBeNull();
  expect((await fetch(`${process.env.E2E_SUPABASE_URL}/storage/v1/object/public/financial-documents/${path}`)).ok).toBe(false);
});

test("a photo is read with OCR and can be rejected; a fake PDF is refused", async ({ page }) => {
  const user = await owner(page, "ocr", "Tarama Deneme A.Ş.");
  const k = 2.6, c = createCanvas(Math.round(595 * k), Math.round(842 * k)), g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#111"; g.font = `${11 * k}px Arial, "DejaVu Sans", sans-serif`;
  for (const [x, y, s] of INVOICE) g.fillText(s, x * k, y * k);
  await page.goto("/app/documents");
  await page.locator("input[type=file]").setInputFiles([
    { name: "foto.png", mimeType: "image/png", buffer: await c.encode("png") },
    { name: "sahte.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html><script>alert(1)</script></html>") },
  ]);
  await expect(page.locator("li.text-neg").filter({ hasText: "sahte.pdf" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("link", { name: new RegExp(t.docs.review) }).first().click();
  await page.waitForURL(/documents\/[0-9a-f-]{36}/);
  await expect(page.getByText("INV-2026-0042").first()).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: t.docs.reject, exact: true }).click();
  const sb = records(user);
  await expect.poll(async () => (await sb.from("document_extractions").select("status")).data).toEqual([{ status: "rejected" }]);
  expect((await sb.from("invoices").select("id")).data).toEqual([]);
});
