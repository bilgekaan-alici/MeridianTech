import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { addInvoice, day, mails, owner, records, t } from "./helpers";

/**
 * One invented company from its first minute to taking its data out, in one browser, on the test project.
 * Three things stand in for the real ones: the account comes from a test function instead of the confirmation mail,
 * the language model is a stub, and mail goes to a local server.
 */
const l = t.loop;
test("the whole journey: fourteen steps of one company", async ({ page }) => {
  test.setTimeout(240_000);
  // 1–2. Account and company.
  const user = await owner(page, "journey", "Yolculuk Deneme A.Ş."), sb = records(user);
  await page.goto("/app");
  await expect(page.getByText(t.ready.setup.title)).toBeVisible();

  // 3. Invoices from a file, 4. one by hand.
  await page.goto("/app/imports");
  await page.getByRole("button", { name: t.imp.modes.receivable }).click();
  const list = `Fatura No,Müşteri,Düzenleme Tarihi,Vade Tarihi,Genel Toplam,Para Birimi\nY-1,Marmara Perakende,${day(-60)},${day(-30)},"60.000,00",TRY\nY-2,Ege Lojistik,${day(-50)},${day(-20)},"25.000,00",TRY\n`;
  await page.locator("input[type=file]").setInputFiles({ name: "faturalar.csv", mimeType: "text/csv", buffer: Buffer.from(list, "utf8") });
  await page.getByRole("button", { name: `${t.imp.commit} (2)` }).click();
  await expect(page.getByText(new RegExp(`2 ${t.imp.committed}`))).toBeVisible();
  await addInvoice(page, { number: "Y-3", party: "Ege Lojistik", total: "5.000,00", issue: day(-10), due: day(20) });
  expect((await sb.from("invoices").select("number, total_minor").order("number")).data).toEqual([{ number: "Y-1", total_minor: 6_000_000 }, { number: "Y-2", total_minor: 2_500_000 }, { number: "Y-3", total_minor: 500_000 }]);

  // 5. Fifteen weeks of bank records.
  await page.goto("/app/imports");
  const rows = Array.from({ length: 15 }, (_, i) => `${day(-105 + i * 7)},-2000.00,TRY,Kira Ltd,Haftalık gider,other`);
  const bank = `date,amount,currency,counterparty,description,category\n${rows.join("\n")}\n${day(-3)},60000.00,TRY,Marmara Perakende,Y-1 fatura ödemesi,revenue\n`;
  await page.locator("input[type=file]").setInputFiles({ name: "banka.csv", mimeType: "text/csv", buffer: Buffer.from(bank, "utf8") });
  await page.getByRole("button", { name: `${t.imp.commit} (16)` }).click();
  await expect(page.getByText(new RegExp(`16 ${t.imp.committed}`))).toBeVisible();

  // 6. The payment is matched to its invoice by a person.
  await page.goto("/app/reconciliation");
  await page.getByRole("button", { name: t.recon.run }).click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: t.recon.approve }).first().click();
  await expect.poll(async () => (await sb.from("invoices").select("status").eq("number", "Y-1").single()).data?.status).toBe("paid");

  // 7. A follow-up for the customer who is late, 8. and what they promised.
  const customer = (await sb.from("customers").select("id").eq("name", "Ege Lojistik").single()).data!.id as string, card = `/app/customers/${customer}`;
  await page.goto(card);
  await page.getByRole("button", { name: l.act.task }).click();
  await page.locator("input[name=date]").fill(day(0));
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
  await expect(page.getByText(l.msg.saved)).toBeVisible();

  // 11 comes before the promise, because a promise in force pauses reminders: drafted, shown, approved, sent.
  const to = `yolculuk-${user.id.slice(0, 8)}@example.test`;
  await page.goto("/app/collections");
  await page.getByRole("button", { name: t.mail.open }).click();
  await page.getByLabel(t.mail.to, { exact: true }).fill(to);
  await page.getByRole("button", { name: t.mail.preview }).click();
  await expect.poll(async () => (await sb.from("email_messages").select("status").single()).data?.status).toBe("draft");
  expect(await mails(to)).toEqual([]);
  await page.locator("input[name=approved]").check();
  await page.getByRole("button", { name: t.mail.send }).click();
  await expect(page.getByText(l.msg.sent)).toBeVisible();
  expect((await mails(to))[0].text).toContain("Y-2");

  await page.goto(card);
  await page.getByRole("button", { name: l.act.promise, exact: true }).first().click();
  await page.locator("input[name=date]").fill(day(5));
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
  await expect(page.getByText(l.msg.promised)).toBeVisible();

  // 9. The forecast: opening the dashboard keeps this week's, once, however often it is opened.
  await page.goto("/app");
  const saved = async () => (await sb.from("financial_forecasts").select("id")).data?.length;
  await expect.poll(saved).toBe(1);
  await page.reload();
  await page.waitForLoadState("networkidle");
  expect(await saved()).toBe(1);
  await expect(page.getByText(t.dash.forecast13)).toBeVisible();
  await page.goto("/app/twin");
  await expect(page.getByRole("row").filter({ hasText: "Y-2" }).filter({ hasText: l.basis.promise })).toBeVisible();

  // 10. An explanation, only after the owner has allowed it.
  await page.goto("/app/settings");
  await page.getByRole("button", { name: t.ai.turnOn }).click();
  await expect(page.getByRole("button", { name: t.ai.turnOff })).toBeVisible();
  await page.goto("/app/agents");
  await page.getByRole("button", { name: t.agents.run, exact: true }).first().click();
  await expect(page.getByText(/^LLM\s*stub-test:1b$/)).toBeVisible();
  await expect(page.getByText("987654321")).toHaveCount(0);

  // 12. The customer pays: the promise counts as kept, the follow-up is done, and the results show both.
  await page.goto("/app/invoices?kind=receivable&status=all");
  const row = page.getByRole("row").filter({ hasText: "Y-2" });
  await row.getByRole("button", { name: t.forms.markPaid }).click();
  await row.locator("input[name=amount]").fill("25.000,00");
  await row.getByRole("button", { name: "✓" }).click();
  await expect.poll(async () => (await sb.from("invoices").select("status").eq("number", "Y-2").single()).data?.status).toBe("paid");
  await page.goto("/app/collections");
  await page.getByRole("button", { name: l.act.done }).click();
  await expect.poll(async () => (await sb.from("collection_tasks").select("status").single()).data?.status).toBe("done");
  await page.goto("/app/results");
  await expect(page.getByText("1 içinden 1")).toHaveCount(2);
  await expect.poll(async () => (await sb.from("activity_days").select("kind")).data).toEqual([{ kind: "results_opened" }]);

  // 13. A report with these records.
  await page.goto("/app/reports/receivables");
  await expect(page.getByRole("row").filter({ hasText: "Ege Lojistik" }).filter({ hasText: /5\.000/ }).first()).toBeVisible(); // only Y-3 is still open

  // 14. Everything out again, in one file.
  await page.goto("/app/settings");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: t.data.download }).first().click();
  const json = readFileSync(await (await download).path(), "utf8");
  for (const x of ["Y-1", "Y-2", "Y-3", "Marmara Perakende", "Kira Ltd"]) expect(json).toContain(x);
});
