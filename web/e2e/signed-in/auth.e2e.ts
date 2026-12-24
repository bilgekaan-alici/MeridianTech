import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { direct, mails, newUser, owner, signIn, t, type User } from "./helpers";

/**
 * Follows a mail link without a mail: the app's own request to Supabase is stopped in the browser (so nothing is sent), and
 * the test project makes the code that the mail would have carried for the challenge in that request.
 */
async function captureLink(page: Page, endpoint: "recover" | "signup") {
  let challenge = "", redirect = "";
  await page.route(`**/auth/v1/${endpoint}**`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback(); // the browser asks first whether it may send it
    const u = new URL(route.request().url());
    challenge = route.request().postDataJSON().code_challenge; redirect = u.searchParams.get("redirect_to") ?? "";
    await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: endpoint === "recover" ? {} : { id: "00000000-0000-4000-8000-000000000000", aud: "authenticated", email: "x@e2e.meridian.test", identities: [], app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } });
  });
  return async (email: string, age?: string): Promise<string> => {
    expect(challenge).not.toBe("");
    const sb = createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const { data, error } = await sb.rpc("e2e_open_link", { p_secret: process.env.E2E_SETUP_SECRET, p_email: email, p_method: endpoint === "recover" ? "recovery" : "email/signup", p_challenge: challenge, ...(age ? { p_age: age } : {}) });
    if (error) throw new Error(`test link: ${error.message}`);
    const link = new URL(redirect);
    link.searchParams.set("code", data as string);
    return link.toString();
  };
}
const tr = (page: Page) => page.context().addCookies([{ name: "meridian_locale", value: "tr", url: "http://localhost:3212" }]);
async function requestReset(page: Page, user: User) {
  await tr(page);
  const link = await captureLink(page, "recover");
  await page.goto("/sign-in");
  await page.getByLabel(t.auth.email).fill(user.email);
  await page.getByRole("button", { name: t.auth.forgot }).click();
  await expect(page.getByText(t.auth.resetSent)).toBeVisible();
  return link;
}

test("forgotten password: link, new password, old one refused; a used, expired or foreign link explains itself", async ({ page, browser }) => {
  const user = await owner(page, "reset", "Sıfırlama Deneme A.Ş.");
  const elsewhere = await direct(user); // somebody who is still signed in with the old password
  await page.context().clearCookies();

  const link = await requestReset(page, user);
  const expired = await link(user.email, "2 hours");
  await page.goto(expired);
  await expect(page.getByText(t.auth.linkFailed)).toBeVisible();

  const good = await (await requestReset(page, user))(user.email);
  const other = await browser.newContext({ baseURL: "http://localhost:3212" });
  const foreign = await other.newPage();
  await tr(foreign);
  await foreign.goto(good); // the link alone, in another browser, opens nothing
  await expect(foreign.getByText(t.auth.linkFailed)).toBeVisible();
  await other.close();

  await page.goto(good);
  await page.waitForURL("**/app/settings**");
  await expect(page.getByLabel(t.account.currentPassword, { exact: true })).toHaveCount(0);
  const password = `${user.password}-Yeni`;
  await page.getByLabel(t.account.newPassword, { exact: true }).fill(password);
  await page.getByLabel(t.account.confirmPassword, { exact: true }).fill(password);
  await page.getByRole("button", { name: t.account.save }).first().click();
  await expect(page.getByText(t.account.saved)).toBeVisible();
  await expect(page.getByLabel(t.account.newPassword, { exact: true })).toHaveValue(""); // cleared after success

  await expect(direct(user)).rejects.toThrow("direct sign-in");
  expect((await elsewhere.auth.refreshSession()).error).not.toBeNull(); // the older session has ended
  await expect.poll(async () => (await mails(user.email)).map((m) => m.subject)).toEqual(["Parolan değiştirildi"]);
  await page.goto(good);
  await expect(page.getByText(t.auth.linkFailed)).toBeVisible(); // a link works once
  await page.context().clearCookies();
  await signIn(page, { ...user, password });
  await expect(page.getByText("Sıfırlama Deneme A.Ş.").first()).toBeVisible();
});

test("registration: checks before sending, then the verification link leads to company setup", async ({ page }) => {
  await tr(page);
  const link = await captureLink(page, "signup");
  await page.goto("/sign-up");
  const pw = page.getByLabel(t.auth.password, { exact: true }), again = page.getByLabel(t.auth.confirm, { exact: true });
  const submit = page.getByRole("button", { name: t.auth.signUp, exact: true });
  const user = await newUser("signup"); // stands for the account that Supabase would have created
  await page.getByLabel(t.auth.email).fill(user.email);

  await pw.fill("Kisa12345"); // 9 characters
  await again.fill("Kisa12345");
  await submit.click();
  expect(await pw.evaluate((e: HTMLInputElement) => e.validity.tooShort)).toBe(true);
  await pw.fill("password1234");
  await expect(page.getByText(`${t.account.strength}: ${t.account.strengths.weak}`)).toBeVisible();
  await pw.fill(user.password);
  await expect(page.getByText(`${t.account.strength}: ${t.account.strengths.strong}`)).toBeVisible();
  await again.fill(`${user.password}x`);
  await submit.click();
  await expect(page.getByText(t.account.mismatch)).toBeVisible();

  await expect(pw).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: t.account.show.replace("{field}", t.auth.password), exact: true }).click();
  await expect(pw).toHaveAttribute("type", "text");
  await again.fill(user.password);
  await submit.click();
  await expect(page.getByText(t.auth.checkEmail)).toBeVisible();
  await page.goto(await link(user.email));
  await page.waitForURL("**/onboarding");
  await expect(page.locator("input[name=name]")).toBeVisible();
});

test("wrong password, unverified address, rate limit and no connection have their own messages", async ({ page }) => {
  await tr(page);
  const user = await newUser("messages");
  await page.goto("/sign-in");
  const attempt = async () => {
    await page.getByLabel(t.auth.email).fill(user.email);
    await page.getByLabel(t.auth.password, { exact: true }).fill("yanlis-sifre-123");
    await page.getByRole("button", { name: t.auth.signIn, exact: true }).click();
  };
  await attempt();
  await expect(page.getByText(t.auth.badLogin)).toBeVisible();
  const answer = (status: number, code: string) => page.route("**/auth/v1/token**", (r) => r.request().method() === "POST"
    ? r.fulfill({ status, headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "*", "x-supabase-api-version": "2024-01-01" }, json: { code, message: "x" } }) : r.fallback());
  await answer(400, "email_not_confirmed");
  await attempt();
  await expect(page.getByText(t.auth.notConfirmed)).toBeVisible();
  await answer(429, "over_request_rate_limit");
  await attempt();
  await expect(page.getByText(t.auth.tooMany)).toBeVisible();
  await page.route("**/auth/v1/**", (r) => r.abort());
  await attempt();
  await expect(page.getByText(t.account.network)).toBeVisible();
  await page.getByRole("button", { name: t.auth.forgot }).click();
  await expect(page.getByText(t.account.network)).toBeVisible();
  await expect(page.getByText(t.auth.resetSent)).toHaveCount(0);
});

test("password form: mismatch, lost connection and ended session; other devices can be signed out", async ({ page, browser }) => {
  const user = await owner(page, "devices", "Cihaz Deneme A.Ş.");
  const ctx = await browser.newContext({ baseURL: "http://localhost:3212" });
  const second = await ctx.newPage();
  await signIn(second, user);
  await expect(second.getByText("Cihaz Deneme A.Ş.").first()).toBeVisible();

  await page.goto("/app/settings");
  const fill = async (a: string, b: string) => {
    await page.getByLabel(t.account.currentPassword, { exact: true }).fill(user.password);
    await page.getByLabel(t.account.newPassword, { exact: true }).fill(a);
    await page.getByLabel(t.account.confirmPassword, { exact: true }).fill(b);
    await page.getByRole("button", { name: t.account.save }).first().click();
  };
  await fill("yeni-sifre-12345", "yeni-sifre-12346");
  await expect(page.getByText(t.account.mismatch)).toBeVisible();
  await page.context().setOffline(true);
  await fill("yeni-sifre-12345", "yeni-sifre-12345");
  await expect(page.getByText(t.account.network)).toBeVisible();
  await page.context().setOffline(false);
  await direct(user); // nothing was changed

  await page.getByRole("button", { name: t.account.others }).click();
  await expect(page.getByText(t.account.othersDone)).toBeVisible();
  await second.goto("/app/settings");
  await expect(second.getByText("Cihaz Deneme A.Ş.")).toHaveCount(0);
  await ctx.close();
  await page.reload();
  await expect(page.getByText("Cihaz Deneme A.Ş.").first()).toBeVisible(); // this browser stays signed in
  const sb = await direct(user);
  expect((await sb.from("audit_logs").select("id").eq("action", "user.sessions_revoked")).data).toHaveLength(1);

  await sb.auth.signOut({ scope: "global" }); // the session ends while the form is open
  await fill("yeni-sifre-12345", "yeni-sifre-12345");
  await expect(page.getByText(t.account.notSignedIn)).toBeVisible();
  await direct(user);
});
