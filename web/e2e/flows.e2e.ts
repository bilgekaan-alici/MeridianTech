import { expect, test } from "@playwright/test";

const URL_ = "http://localhost:3211";
test.beforeEach(({ context }) => context.addCookies([{ name: "meridian_locale", value: "en", url: URL_ }]));

test("language switch changes the page and stays", async ({ page }) => {
  await page.goto("/app");
  await page.getByRole("button", { name: "tr", exact: true }).first().click();
  await expect(page.locator("html")).toHaveAttribute("lang", "tr");
  await page.goto("/app/risks");
  await expect(page.locator("html")).toHaveAttribute("lang", "tr");
});

test("demo data is marked as fictional", async ({ page }) => {
  await page.goto("/app");
  await expect(page.getByText(/fictional company/)).toBeVisible();
});

test("every navigation link opens", async ({ page, request }) => {
  await page.goto("/app");
  const links = await page.locator("nav a").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!))]);
  expect(links.length).toBeGreaterThanOrEqual(20);
  for (const l of links) expect((await request.get(l)).status(), l).toBe(200);
});

test("scenario: a preset is explained and reset clears it", async ({ page }) => {
  await page.goto("/app/scenarios");
  await expect(page.getByText("Change an assumption to see its effect.")).toBeVisible();
  await page.getByRole("button", { name: "Pessimistic" }).click();
  await expect(page.getByText("Customers pay later", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByText("Change an assumption to see its effect.")).toBeVisible();
});

test("import preview reads Turkish amounts, finds duplicates and saves nothing in the demo", async ({ page }) => {
  await page.goto("/app/imports");
  const csv = "tarih;tutar;para birimi;karşı taraf;açıklama\n01.12.2026;12.500;TRY;Ege Lojistik;Fatura 1\n02.12.2026;-99,90;TRY;Kırtasiye;Fiş\n02.12.2026;-99,90;TRY;Kırtasiye;Fiş\n31.02.2026;10,00;TRY;X;Y\n";
  await page.locator("input[type=file]").setInputFiles({ name: "hareketler.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await expect(page.getByText(/preview: 2 .* · 1 .* · 1 /)).toBeVisible();
  await expect(page.getByText(/invalid date/)).toHaveCount(2); // once at the row, once in the file check
  await expect(page.getByText(/invalid date/).last()).toBeVisible();
  await expect(page.locator("tbody").filter({ hasText: "Ege Lojistik" })).toContainText("12500.00");
  await expect(page.getByRole("button", { name: /\(2\)/ })).toBeDisabled();
  await expect(page.getByText("2 rows will be imported")).toBeVisible();
  await expect(page.getByText("1 repeated in the file")).toBeVisible();
  await page.getByText("Details", { exact: true }).click();
  await expect(page.getByText("day and month are never mixed up · 1 could not be read")).toBeVisible();
});

test("transactions can be searched", async ({ page }) => {
  await page.goto("/app/transactions");
  await page.getByRole("textbox", { name: "Search" }).fill("payroll");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/q=payroll/);
  for (const row of await page.locator("tbody tr").all()) await expect(row).toContainText(/payroll/i);
});

test("a report follows the chosen period", async ({ page }) => {
  await page.goto("/app/reports/monthly");
  const select = page.locator("select").last();
  const other = await select.locator("option:not(:checked)").first().getAttribute("value");
  await select.selectOption(other!);
  await expect(page).toHaveURL(new RegExp(`period=${other}`));
});

test("a risk leads to its records", async ({ page }) => {
  await page.goto("/app/evidence");
  await page.locator("a[href^='/app/evidence?id=']").first().click();
  await expect(page.getByText("Method version")).toBeVisible();
});

test("phone menu opens and navigates", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/app");
  await page.locator("header button").first().click();
  await page.getByRole("link", { name: "Risk", exact: false }).first().click();
  await expect(page).toHaveURL(/\/app\/risks/);
});

test("unknown addresses get a 404 page", async ({ page }) => {
  for (const p of ["/nope", "/app/reports/nope"]) {
    expect((await page.goto(p))?.status(), p).toBe(404);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  }
});

test("data routes refuse a visitor without a session", async ({ request }) => {
  const origin = { Origin: URL_ };
  for (const [path, options] of [
    ["/api/export", { form: { scope: "organization" } }], ["/api/import", { multipart: { file: { name: "a.csv", mimeType: "text/csv", buffer: Buffer.from("a,b") } } }],
    ["/api/import/invoices", { multipart: { file: { name: "a.csv", mimeType: "text/csv", buffer: Buffer.from("a,b") } } }], ["/api/documents", { multipart: { file: { name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") } } }],
    ["/api/billing/webhook", { data: "{}" }],
  ] as const) {
    const r = await request.post(path, { headers: origin, ...options });
    expect(r.status(), path).toBeGreaterThanOrEqual(400);
    const foreign = await request.post(path, { headers: { Origin: "https://evil.example" }, ...options });
    expect(foreign.status(), `${path} from another site`).toBeGreaterThanOrEqual(400);
  }
  expect((await request.get("/api/files/3e5b64ae-6d6c-4015-91c8-907d381ddd00")).status()).toBeGreaterThanOrEqual(400);
});

test("security headers and health", async ({ request }) => {
  const a = await request.get("/app"), b = await request.get("/app");
  const csp = a.headers()["content-security-policy"];
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toBe(b.headers()["content-security-policy"]); // a new nonce for every response
  expect(a.headers()["x-content-type-options"]).toBe("nosniff");
  expect(a.headers()["x-powered-by"]).toBeUndefined();
  const h = await request.get("/api/health");
  expect(h.status()).toBe(200);
  expect(await h.json()).toEqual({ status: "ok", checks: { signIn: "off", database: "off", rates: "off", jobs: "off", ai: "off", ml: "off" } });
});
