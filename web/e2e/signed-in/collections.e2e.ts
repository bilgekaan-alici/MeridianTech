import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { addInvoice, day, direct, mails, newUser, owner, records, t } from "./helpers";

// The whole loop on real records of the test project: overdue → promise → forecast → missed or kept → priority → approved reminder → outcome.
const l = t.loop;
const age = async (id: string, days: number) => {
  const sb = createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { error } = await sb.rpc("e2e_age_promise", { p_secret: process.env.E2E_SETUP_SECRET, p_id: id, p_days: days });
  if (error) throw new Error(error.message);
};
/** Pictures of the steps for the owner, only when asked for: E2E_SHOTS=<folder>. */
const shot = async (page: Page, name: string) => { if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png`, fullPage: true }); };
const open = (page: Page, name: string) => page.locator("details").filter({ hasText: name }).first();
const score = async (page: Page, name: string) => Number(/(\d+)\s*$/.exec((await open(page, name).locator("summary").first().innerText()).trim())![1]);
async function promise(page: Page, date: string, amount?: string) {
  await page.getByRole("button", { name: l.act.promise, exact: true }).first().click();
  if (amount) await page.locator("input[name^=amount_]").first().fill(amount);
  await page.locator("input[name=date]").fill(date);
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
}

test("overdue, promise, forecast, missed promise, approved follow-up, kept promise", async ({ page }) => {
  test.setTimeout(150_000);
  const user = await owner(page, "loop", "Tahsilat Deneme A.Ş."), sb = records(user);
  await addInvoice(page, { number: "T-1", party: "Söz Müşterisi", total: "5.000,00", issue: day(-31), due: day(-1) });
  const customer = (await sb.from("customers").select("id").single()).data!.id as string, invoice = (await sb.from("invoices").select("id, status, total_minor").single()).data!;

  // 1. The invoice became overdue yesterday.
  await page.goto("/app/collections");
  await expect(page.getByText(l.change.overdue).first()).toBeVisible();
  const before = await score(page, "Söz Müşterisi");

  // 2. The customer promises to pay in 5 days. More than the open amount is refused.
  await promise(page, day(5), "5.000,01");
  await expect(page.getByText(l.msg.too_much)).toBeVisible();
  await page.locator("input[name^=amount_]").first().fill("5.000,00");
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
  await expect(page.getByText(l.msg.promised)).toBeVisible();
  const p1 = (await sb.from("payment_promises").select("id, amount_minor, currency, promised_on, responsible_id").single()).data!;
  expect(p1).toMatchObject({ amount_minor: 500_000, currency: "TRY", promised_on: day(5), responsible_id: user.id });
  expect((await sb.from("invoices").select("id, status, total_minor").single()).data).toEqual(invoice); // the invoice is untouched

  await shot(page, "1-soz");
  // 3. The reminder pauses, on the page and in the database.
  await expect(page.getByText(l.mail.state.promise)).toBeVisible();
  const args = { p_id: null, p_customer: customer, p_recipient: "a@example.test", p_subject: "s", p_body: "b", p_invoices: [invoice.id], p_stage: "early", p_language: "tr" };
  expect((await sb.rpc("save_reminder", args)).error?.message).toBe("promise in force");

  // 4. The forecast view with promises uses the promised date, and is saved with its expectation.
  await page.goto("/app/twin");
  await expect(page.getByRole("row").filter({ hasText: "T-1" }).filter({ hasText: l.basis.promise })).toBeVisible();
  await shot(page, "2-tahmin");
  await page.locator("select[name=method]").selectOption("promises");
  await page.getByRole("button", { name: t.intel.saveSnapshot }).click();
  await expect.poll(async () => (await sb.from("forecast_invoice_expectations").select("basis, expected_on, amount_minor, promise_id")).data).toEqual([{ basis: "promise", expected_on: day(5), amount_minor: 500_000, promise_id: p1.id }]);
  expect((await sb.from("financial_forecasts").select("method").single()).data).toEqual({ method: "deterministic-13w-v5" });

  // 5. Days later: nothing was paid, but the records hold no newer bank data, so a person has to confirm it.
  await age(p1.id, 10);
  await page.goto("/app/collections");
  await expect(page.getByText(l.checkHelp)).toBeVisible();
  await page.getByRole("button", { name: l.act.unpaid }).click();
  await expect(page.getByText(l.checkHelp)).toHaveCount(0);
  await page.goto(`/app/customers/${customer}`);
  await expect(page.getByRole("row").filter({ has: page.getByText(l.status.missed, { exact: true }) })).toBeVisible();

  await shot(page, "3-tutulmadi");
  // 6. The missed promise raises the priority, creates a risk, and leaves the forecast view with promises without a date.
  await page.goto("/app/collections");
  expect(await score(page, "Söz Müşterisi")).toBeGreaterThan(before);
  await page.goto("/app/twin");
  await expect(page.getByRole("row").filter({ hasText: "T-1" }).filter({ hasText: l.why.broken_promise })).toBeVisible();
  await page.goto("/app/risks");
  await expect(page.getByText(t.risk.brokenPromise.replace("{customer}", "Söz Müşterisi")).first()).toBeVisible();

  // 7. A reminder is drafted, changed, approved and sent. Nothing leaves before the approval.
  const to = `soz-${user.id.slice(0, 8)}@example.test`;
  await page.goto("/app/collections");
  await page.getByRole("button", { name: t.mail.open }).click();
  await page.getByLabel(t.mail.to, { exact: true }).fill(to);
  await page.getByRole("button", { name: t.mail.preview }).click();
  await page.getByRole("button", { name: t.mail.back }).click();
  const body = page.locator("textarea[name=body]");
  await body.fill(`${await body.inputValue()}\nEk satır.`);
  await page.getByRole("button", { name: t.mail.preview }).click();
  await expect.poll(async () => (await sb.from("email_messages").select("status, version, approved_at").single()).data).toEqual({ status: "draft", version: 2, approved_at: null });
  expect(await mails(to)).toEqual([]);
  await page.locator("input[name=approved]").check();
  await page.getByRole("button", { name: t.mail.send }).click();
  await expect(page.getByText(l.msg.sent)).toBeVisible();
  const [sent] = await mails(to);
  expect(sent.text).toContain("T-1");
  expect(sent.text).toContain("Ek satır.");
  await shot(page, "4-gonderildi");
  expect((await sb.from("email_messages").select("status, approved_by, invoice_ids").single()).data).toEqual({ status: "accepted", approved_by: user.id, invoice_ids: [invoice.id] });

  // 8. A new promise is kept: the payment is recorded, and the outcome shows on the customer.
  await promise(page, day(2));
  await expect(page.getByText(l.msg.promised)).toBeVisible();
  await page.goto("/app/invoices?kind=receivable&status=all");
  const row = page.getByRole("row").filter({ hasText: "T-1" });
  await row.getByRole("button", { name: t.forms.markPaid }).click();
  await row.locator("input[name=amount]").fill("5.000,00");
  await row.getByRole("button", { name: "✓" }).click();
  await expect.poll(async () => (await sb.from("invoices").select("status").single()).data?.status).toBe("paid");
  await page.goto(`/app/customers/${customer}`);
  await expect(page.getByRole("row").filter({ has: page.getByText(l.status.fulfilled, { exact: true }) })).toBeVisible();
  await expect(page.getByRole("row").filter({ has: page.getByText(l.status.missed, { exact: true }) })).toBeVisible(); // the first one stays in the history
  await expect(page.getByText(l.profile.insufficient).first()).toBeVisible(); // one paid invoice is no basis for a score

  await shot(page, "5-sonuc");
  // 9. Every step is in the audit log.
  const actions = (await sb.from("audit_logs").select("action")).data!.map((x) => x.action);
  for (const a of ["promise.recorded", "promise.checked_unpaid", "email.approved", "email.sent", "payment.recorded"]) expect(actions).toContain(a);

  // 10. Another company sees and changes nothing.
  const other = await direct(await newUser("other"));
  for (const table of ["payment_promises", "collection_contacts", "collection_tasks", "invoice_disputes", "forecast_invoice_expectations", "email_messages"]) expect((await other.from(table).select("id")).data).toEqual([]);
  expect((await other.rpc("cancel_promise", { p_id: p1.id, p_reason: "x" })).error?.code).toBe("42501");
});

test("moving and cancelling a promise, partial payment, dispute, follow-up, stop, discarded draft", async ({ page }) => {
  test.setTimeout(150_000);
  const user = await owner(page, "steps", "Takip Deneme A.Ş."), sb = records(user);
  await addInvoice(page, { number: "K-1", party: "Kısmi Müşteri", total: "1.000,00", issue: day(-40), due: day(-10) });
  const customer = (await sb.from("customers").select("id").single()).data!.id as string;
  const card = `/app/customers/${customer}`;
  await page.goto(card);
  await promise(page, day(3));
  await expect(page.getByText(l.msg.promised)).toBeVisible();

  await page.getByRole("button", { name: l.act.move }).click();
  await page.locator("input[name=date]").fill(day(8));
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
  await expect(page.getByRole("row").filter({ has: page.getByText(l.status.rescheduled, { exact: true }) })).toBeVisible();

  await page.goto("/app/invoices?kind=receivable&status=all");
  const row = page.getByRole("row").filter({ hasText: "K-1" });
  await row.getByRole("button", { name: t.forms.markPaid }).click();
  await row.locator("input[name=amount]").fill("400,00");
  await row.getByRole("button", { name: "✓" }).click();
  await expect.poll(async () => (await sb.from("payments").select("amount_minor")).data).toEqual([{ amount_minor: 40_000 }]);
  await page.goto(card);
  await expect(page.getByRole("row").filter({ has: page.getByText(l.status.partial, { exact: true }) })).toBeVisible();

  await page.getByRole("button", { name: l.act.cancel }).click();
  await page.locator("input[name=reason]").fill("Yanlış fatura");
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
  await expect(page.getByRole("row").filter({ has: page.getByText(l.status.cancelled, { exact: true }) })).toBeVisible();

  // Follow-up: assigned, shown on the worklist, done.
  await page.getByRole("button", { name: l.act.task }).click();
  await page.locator("input[name=date]").fill(day(0));
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
  await expect(page.getByText(l.msg.saved)).toBeVisible();
  await page.goto("/app/collections");
  await page.getByRole("button", { name: l.act.done }).click();
  await expect.poll(async () => (await sb.from("collection_tasks").select("status, assigned_to").single()).data).toEqual({ status: "done", assigned_to: user.id });

  // A draft with a suggested opening, then discarded: nothing is sent.
  await page.goto("/app/settings");
  await page.getByRole("button", { name: t.ai.turnOn }).click();
  await expect(page.getByRole("button", { name: t.ai.turnOff })).toBeVisible();
  const to = `taslak-${user.id.slice(0, 8)}@example.test`;
  await page.goto("/app/collections");
  await page.getByRole("button", { name: t.mail.open }).click();
  await page.getByRole("button", { name: l.mail.ai }).click();
  await expect(page.locator("textarea[name=body]")).toHaveValue(/Ödemenizi henüz göremedik/);
  await page.getByLabel(l.mail.lang).selectOption("en");
  const english = await page.locator("textarea[name=body]").inputValue();
  await page.getByRole("button", { name: l.mail.ai }).click();
  await expect(page.getByText(l.mail.aiRejected)).toBeVisible(); // the invented number never reaches the text
  await expect(page.locator("textarea[name=body]")).toHaveValue(english);
  await page.getByLabel(t.mail.to, { exact: true }).fill(to);
  await page.getByRole("button", { name: t.mail.preview }).click();
  await page.getByRole("button", { name: l.mail.cancelDraft }).click();
  await expect.poll(async () => (await sb.from("email_messages").select("status").single()).data?.status).toBe("cancelled");
  expect(await mails(to)).toEqual([]);

  // A dispute pauses reminders until it is closed; a stop pauses them for the customer.
  await page.goto(card);
  await page.getByRole("button", { name: l.act.dispute }).click();
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
  await expect(page.getByText(l.mail.state.dispute)).toBeVisible();
  await page.getByRole("button", { name: l.act.closeDispute }).click();
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
  await expect(page.getByText(l.closed.will_pay).first()).toBeVisible();
  await page.getByRole("button", { name: l.act.stop }).click();
  await page.getByRole("button", { name: l.act.save, exact: true }).click();
  await expect(page.getByText(l.stopped).first()).toBeVisible();
  await expect(page.getByRole("button", { name: t.mail.open })).toHaveCount(0);
});
