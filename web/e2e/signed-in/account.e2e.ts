import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { addInvoice, direct, newUser, owner, signIn, t, totp } from "./helpers";

const signOut = async (page: Page) => {
  await page.goto("/app/settings");
  await page.getByRole("button", { name: t.common.signOut }).first().click();
  await page.waitForURL("**/sign-in");
};

test("two-step verification: setup, sign-in, recovery code", async ({ page }) => {
  test.setTimeout(150_000);
  const user = await owner(page, "mfa", "Güvenlik Deneme A.Ş.");
  await page.goto("/app/settings");
  await page.getByRole("button", { name: t.mfa.start }).click();
  const secret = (await page.locator("code.select-all").innerText()).replace(/\s/g, "");
  await page.locator("input[name=code]").fill("000000");
  await page.getByRole("button", { name: t.mfa.confirm }).click();
  await expect(page.getByText(t.mfa.badCode)).toBeVisible();
  await page.locator("input[name=code]").fill(totp(secret));
  await page.getByRole("button", { name: t.mfa.confirm }).click();
  await expect(page.getByText(t.recovery.save)).toBeVisible();
  const codes = await page.locator("[role=alert] li").allInnerTexts();
  expect(codes).toHaveLength(10);
  await page.getByRole("button", { name: t.recovery.done }).click();

  // A stolen password alone reads nothing, not even by calling the database directly.
  const passwordOnly = await direct(user);
  for (const table of ["organizations", "transactions", "audit_logs", "organization_members"]) expect((await passwordOnly.from(table).select("*")).data ?? [], table).toEqual([]);

  await signOut(page);
  await signIn(page, user);
  await page.waitForURL("**/mfa**");
  await page.goto("/app/invoices");
  await page.waitForURL("**/mfa**");
  await page.waitForTimeout(31_000 - (Date.now() % 30_000)); // the next code, in case a code works only once
  await page.locator("input[name=code]").fill(totp(secret));
  await page.getByRole("button", { name: t.mfa.verify }).click();
  await page.waitForURL("**/app/invoices");

  await signOut(page);
  await signIn(page, user);
  await page.waitForURL("**/mfa**");
  await page.getByRole("button", { name: t.recovery.use }).click();
  await page.locator("input[name=code]").fill("0000-0000-0000-0000");
  await page.getByRole("button", { name: t.recovery.submit }).click();
  await expect(page.getByText(t.recovery.invalid)).toBeVisible();
  await page.locator("input[name=code]").fill(codes[3]);
  await page.getByRole("button", { name: t.recovery.submit }).click();
  await page.waitForURL("**/app/settings?recovered=1");
  await expect(page.getByText(t.recovery.usedNotice)).toBeVisible();
  await expect(page.getByText("Güvenlik Deneme A.Ş.").first()).toBeVisible();
});

test("password change, data export, deletion request and withdrawal", async ({ page }) => {
  const user = await owner(page, "rights", "Veri Deneme A.Ş.");
  await addInvoice(page, { number: "V-1", party: "Müşteri", total: "100,00" });
  await page.goto("/app/settings");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: t.data.download }).first().click();
  const file = await download;
  const json = readFileSync(await file.path(), "utf8");
  expect(JSON.parse(json)).toBeTruthy();
  expect(json).toContain("V-1");

  await page.getByText(t.data.deleteOrg, { exact: true }).click();
  const org = page.locator("details[open]");
  await org.locator("input[name=confirm]").fill("yanlış ad");
  await org.getByRole("button", { name: t.data.request }).click();
  await expect(page.getByText(t.data.nameMismatch)).toBeVisible();
  await page.locator("details[open] input[name=confirm]").fill("Veri Deneme A.Ş.");
  await page.locator("details[open]").getByRole("button", { name: t.data.request }).click();
  await page.getByRole("button", { name: t.data.withdraw }).click();
  const sb = await direct(user);
  await expect.poll(async () => (await sb.from("deletion_requests").select("status")).data).toEqual([{ status: "cancelled" }]);
  expect((await sb.from("invoices").select("id")).data).toHaveLength(1);

  const password = `${user.password}-Yeni1`;
  await page.goto("/app/settings");
  const change = async (current: string) => {
    await page.getByLabel(t.account.currentPassword, { exact: true }).fill(current);
    await page.locator("input[name=password]").fill(password);
    await page.locator("input[name=confirm][type=password]").fill(password);
    await page.getByRole("button", { name: t.account.save }).first().click();
  };
  await change("yanlış-eski-şifre");
  await expect(page.getByText(t.account.wrongCurrent)).toBeVisible();
  await direct(user); // the old password still works, so nothing was changed
  // The server decides, not the page: without the field, and with ?reset=1 in the address, it still refuses.
  await page.goto("/app/settings?reset=1");
  await page.getByLabel(t.account.currentPassword, { exact: true }).evaluate((el) => el.remove());
  await page.locator("input[name=password]").fill(password);
  await page.locator("input[name=confirm][type=password]").fill(password);
  await page.getByRole("button", { name: t.account.save }).first().click();
  await expect(page.getByText(t.account.wrongCurrent)).toBeVisible();
  await page.goto("/app/settings");
  await change(user.password);
  await expect(page.getByText(t.account.saved)).toBeVisible();
  await expect(direct(user)).rejects.toThrow("direct sign-in");
  await signOut(page);
  await signIn(page, { ...user, password });
  await page.waitForURL("**/app");
  await expect(page.getByText("Veri Deneme A.Ş.").first()).toBeVisible();
});

test("team: invitation, roles, removal, and no access across companies", async ({ page, browser }) => {
  const boss = await owner(page, "boss", "Ekip Deneme A.Ş.");
  await addInvoice(page, { number: "E-1", party: "Müşteri", total: "100,00" });
  const member = await newUser("member"), other = await newUser("other");
  const invite = async (email: string) => {
    await page.goto("/app/team");
    await page.locator("input[name=email]").fill(email);
    await page.getByRole("button", { name: t.team.sendInvite }).click();
    return new URL(await page.getByLabel(t.team.inviteLink).inputValue()).pathname;
  };
  const link = await invite(member.email);

  const ctx = await browser.newContext({ baseURL: "http://localhost:3212" });
  const wrong = await ctx.newPage();
  await signIn(wrong, other, link);
  await expect(wrong.getByRole("button", { name: t.team.acceptButton })).toHaveCount(0);
  await ctx.clearCookies();

  const p = await ctx.newPage();
  await signIn(p, member, link);
  await p.getByRole("button", { name: t.team.acceptButton }).click();
  await p.waitForURL("**/app**");
  await p.goto("/app/invoices");
  await expect(p.getByRole("row").filter({ hasText: "E-1" })).toBeVisible();
  await expect(p.locator("input[name=total]")).toHaveCount(0); // a viewer has no form

  const viewer = await direct(member);
  const { data: org } = await viewer.from("organizations").select("id").single();
  expect((await viewer.from("customers").insert({ organization_id: org!.id, name: "Sızma" })).error).not.toBeNull();
  expect((await viewer.from("organization_members").update({ role: "owner" }).eq("user_id", member.id).select()).data ?? []).toEqual([]);

  await page.goto("/app/team");
  await page.getByLabel(`${t.team.role}: ${member.email}`).selectOption("finance_manager");
  await page.getByRole("button", { name: t.team.change, exact: true }).click();
  const admin = await direct(boss);
  await expect.poll(async () => (await admin.from("organization_members").select("role").eq("user_id", member.id).single()).data?.role).toBe("finance_manager");
  await p.reload();
  await expect(p.locator("input[name=total]")).toBeVisible();

  // A different company's owner sees and changes nothing here.
  const foreign = await direct(other);
  for (const table of ["organizations", "invoices", "customers", "audit_logs", "organization_invitations"]) expect((await foreign.from(table).select("*")).data ?? [], table).toEqual([]);
  expect((await foreign.from("invoices").update({ status: "void" }).eq("organization_id", org!.id).select()).data ?? []).toEqual([]);

  await page.reload();
  await page.getByRole("button", { name: `${t.team.remove}: ${member.email}` }).click();
  await page.getByRole("button", { name: t.team.removeConfirm }).click();
  await expect.poll(async () => (await viewer.from("invoices").select("id")).data).toEqual([]);
  await p.goto("/app/invoices");
  await expect(p.getByRole("row").filter({ hasText: "E-1" })).toHaveCount(0);
  await ctx.close();
});
