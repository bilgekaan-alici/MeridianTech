import { expect, request, test } from "@playwright/test";
import { owner, records, textPdf } from "./helpers";

/** The addresses behind the screens, asked directly: without a session, from another site, and by another company. */
const BASE = "http://localhost:3212", NOBODY = "00000000-0000-4000-8000-000000000000";
const INVOICE: [number, number, string][] = [[40, 50, "INVOICE"], [40, 75, "Northwind Supplies Ltd"], [350, 75, "Invoice No:"], [450, 75, "INV-9"], [350, 90, "Invoice Date:"], [450, 90, "12 March 2026"], [370, 300, "Subtotal"], [480, 300, "$100.00"], [370, 315, "VAT (20%)"], [480, 315, "$20.00"], [370, 330, "Total"], [480, 330, "$120.00"]];
const csv = { name: "x.csv", mimeType: "text/csv", buffer: Buffer.from("Tarih;Tutar;Para Birimi\n01.12.2026;10,00;TRY\n") };

test("without a session no address gives or takes company data, and another site is refused", async () => {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: BASE, "x-forwarded-for": "203.0.113.1" } }), foreign = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: "https://baska-site.example" } }), bare = await request.newContext({ baseURL: BASE });
  for (const [path, multipart] of [["/api/import", { file: csv }], ["/api/import/invoices", { file: csv, kind: "receivable" }], ["/api/documents", { file: csv }], ["/api/export", { scope: "organization" }], ["/api/export", { scope: "me" }]] as const) {
    expect((await api.post(path, { multipart })).status(), path).toBe(401);
    for (const other of [foreign, bare]) expect((await other.post(path, { multipart })).status(), path).toBe(403);
  }
  expect((await foreign.post("/api/agents/cfo", { data: {} })).status()).toBe(403);
  for (const path of [`/api/files/${NOBODY}`, `/api/documents/${NOBODY}/preview`]) expect((await api.get(path)).status(), path).toBe(401);
  expect((await api.post("/api/billing/webhook", { data: { type: "customer.subscription.updated" } })).status()).toBeGreaterThanOrEqual(400);
  const health = await (await api.get("/api/health")).text();
  expect(health).not.toMatch(/supabase|key|password|\d+\.\d+\.\d+/i);
  const page = await api.get("/app", { maxRedirects: 0 });
  expect([200, 302, 303, 307]).toContain(page.status());
  await Promise.all([api.dispose(), foreign.dispose(), bare.dispose()]);
});

test("one address cannot keep sending files: the eleventh import in a minute is refused", async () => {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: BASE, "x-forwarded-for": "203.0.113.2" } }), got: number[] = [];
  for (let i = 0; i < 11; i++) got.push((await api.post("/api/import", { multipart: { file: csv } })).status());
  expect(got).toEqual([...Array(10).fill(401), 429]);
  await api.dispose();
});

test("an uploaded file belongs to its company: not by its address, not from storage", async ({ page, browser }) => {
  const mine = await owner(page, "filea", "Dosya Sahibi A.Ş."), sb = records(mine);
  const up = await page.request.post("/api/documents", { headers: { origin: BASE }, multipart: { file: { name: "gizli.pdf", mimeType: "application/pdf", buffer: textPdf(INVOICE) } } });
  expect(up.status()).toBeLessThan(300);
  const file = (await sb.from("imported_files").select("id, storage_path").single()).data!, doc = (await up.json()).id as string;
  const got = await page.request.get(`/api/files/${file.id}`);
  expect(got.status()).toBe(200);
  expect(got.headers()["content-disposition"]).toContain("attachment");

  const ctx = await browser.newContext({ baseURL: BASE }), p = await ctx.newPage();
  const other = await owner(p, "fileb", "Yabancı Ltd. Şti."), theirs = records(other);
  expect((await p.request.get(`/api/files/${file.id}`)).status()).toBe(404);
  expect((await p.request.get(`/api/documents/${doc}/preview`)).status()).toBe(404);
  expect((await theirs.storage.from("financial-documents").download(file.storage_path)).error).not.toBeNull();
  expect((await theirs.storage.from("financial-documents").createSignedUrl(file.storage_path, 60)).error).not.toBeNull();
  // A program renamed to .pdf, and a picture that is a web page, are refused by their content.
  for (const [name, mimeType, text] of [["fatura.pdf", "application/pdf", "MZ not a pdf"], ["foto.png", "image/png", "<html><script>1</script></html>"]]) {
    const r = await p.request.post("/api/documents", { headers: { origin: BASE }, multipart: { file: { name, mimeType, buffer: Buffer.from(text) } } });
    expect(r.status(), name).toBeGreaterThanOrEqual(400);
  }
  await ctx.close();
});
