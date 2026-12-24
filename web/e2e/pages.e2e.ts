import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const APP = ["", "/agents", "/billing", "/cash-flow", "/collections", "/customers", "/customers/c-polaris", "/documents", "/evidence?id=forecast", "/imports", "/invoices", "/markets", "/models",
  "/reconciliation", "/reports", "/results", "/results?compare=1", "/risks", "/scenarios", "/settings", "/suppliers", "/team", "/transactions", "/trust", "/twin",
  ...["weekly", "monthly", "cash-flow", "receivables", "risk", "board"].map((k) => `/reports/${k}`)].map((p) => `/app${p}`);
const PAGES = ["/", "/try", "/sign-in", "/sign-up", "/onboarding", ...APP];

const locale = (page: Page, value: "en" | "tr") => page.context().addCookies([{ name: "meridian_locale", value, url: "http://localhost:3211" }]);

for (const view of [{ name: "phone, Turkish, dark", width: 375, height: 812, lang: "tr", scheme: "dark" }, { name: "desktop, English, light", width: 1280, height: 900, lang: "en", scheme: "light" }] as const) {
  test.describe(view.name, () => {
    test.use({ viewport: { width: view.width, height: view.height }, colorScheme: view.scheme });
    for (const path of PAGES) {
      test(path, async ({ page }) => {
        const errors: string[] = [];
        page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
        page.on("pageerror", (e) => errors.push(e.message));
        await locale(page, view.lang);
        const res = await page.goto(path, { waitUntil: "load" });
        expect(res?.status()).toBe(200);
        await expect(page.locator("html")).toHaveAttribute("lang", view.lang);
        const wide = await page.evaluate(() => {
          const w = document.documentElement.clientWidth;
          if (document.documentElement.scrollWidth <= w) return [];
          return [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > w + 1 && !e.closest(".overflow-x-auto")).slice(0, 5).map((e) => `${e.tagName}.${e.getAttribute("class")}`);
        });
        expect(wide, "page scrolls sideways").toEqual([]);
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
        const serious = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
        expect(serious).toEqual([]);
        expect(errors).toEqual([]);
      });
    }
  });
}
