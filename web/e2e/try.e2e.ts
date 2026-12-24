import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import * as XLSX from "xlsx";

const URL_ = "http://localhost:3211";
const lang = (page: Page, value: "en" | "tr") => page.context().addCookies([{ name: "meridian_locale", value, url: URL_ }]);
const pick = (page: Page, name: string, buffer: Buffer) => page.locator("input[type=file]").setInputFiles({ name, mimeType: "application/octet-stream", buffer });

test("a plain Excel list gives a call list, and nothing about it leaves the browser", async ({ page }) => {
  await lang(page, "tr");
  await page.goto("/try", { waitUntil: "networkidle" });
  const sent: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" || /Gizli|Ticaret/i.test(decodeURIComponent(r.url()))) sent.push(`${r.method()} ${r.url()}`); });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["ALACAK LİSTESİ"], [], ["Müşteri", "Tutar", "Vade"], ["Gizli Ticaret", 12500.5, "01.09.2026"], ["Veli Yapı", 900, "01.12.2026"]]), "Sayfa1");
  await pick(page, "alacak.xlsx", XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
  await expect(page.getByText("₺13.401", { exact: true }).first()).toBeVisible();
  await expect(page.locator("ol > li").first()).toContainText("Gizli Ticaret");
  await page.getByLabel("Kredinin yıllık faizi (%)").fill("50");
  await expect(page.getByText(/yaklaşık ₺.* faiz öderdin/)).toBeVisible();

  await page.getByLabel("Müşteri adlarını gizle").check();
  await expect(page.locator("ol > li").first()).toContainText("Müşteri 1");
  await expect(page.locator("main")).not.toContainText("Gizli");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Adsız kopyayı indir" }).click()]);
  const text = await readFile(await file.path(), "utf8");
  expect(text).toContain("Müşteri 1;");
  expect(text).not.toMatch(/Gizli|Veli/);
  expect(sent).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain("Gizli");
});

test("the example, a wrong file and a file without an amount are explained", async ({ page }) => {
  await lang(page, "en");
  await page.goto("/try", { waitUntil: "networkidle" });
  await pick(page, "photo.png", Buffer.from("x"));
  await expect(page.locator("main").getByRole("alert")).toBeVisible();
  await pick(page, "list.csv", Buffer.from("customer;due date\nAli;01.12.2026\n"));
  await expect(page.getByText(/Choose a column for: Invoice amount/)).toBeVisible();
  await pick(page, "list.csv", Buffer.from("Ali Ticaret;$12.500,00;15.11.2026\nVeli;900,00 USD;15.12.2026\n"));
  await expect(page.getByText(/The columns were guessed/)).toBeVisible();
  await expect(page.getByText("$13,400", { exact: true }).first()).toBeVisible();
  await pick(page, "days.csv", Buffer.from("Müşteri;Bakiye;Gecikme Günü\nAli;12.500,00;35\nVeli;900,00;3\n"));
  await expect(page.getByText(/counted back from today/)).toBeVisible();
  await expect(page.getByText(/^TRY\s13,400$/).first()).toBeVisible();
  await page.getByRole("button", { name: /show me an example/ }).click();
  await expect(page.getByText("The companies and amounts are made up.", { exact: false })).toBeVisible();
  await expect(page.locator("ol > li").first()).toContainText("Ege Lojistik");
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
});

test("the example fits a phone, and prints dark on white from a dark screen", async ({ page }) => {
  await lang(page, "tr");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/try", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /örnekle göster/ }).click();
  await expect(page.locator("ol > li").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  expect(await page.evaluate(() => getComputedStyle(document.body).color)).toBe("rgb(18, 24, 38)");
});

test("a first visit is in the language of the browser", async ({ browser }) => {
  for (const [locale, html] of [["tr-TR", "tr"], ["de-DE", "en"]] as const) {
    const ctx = await browser.newContext({ locale });
    const page = await ctx.newPage();
    await page.goto(`${URL_}/`);
    await expect(page.locator("html")).toHaveAttribute("lang", html);
    await ctx.close();
  }
});
