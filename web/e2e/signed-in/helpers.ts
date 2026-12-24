import { createHmac, randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";
import { dictionaries } from "../../src/lib/i18n/dictionaries";

export const t = dictionaries.tr;
export const msg = t.forms.msg as Record<string, string>;
export interface User { id: string; email: string; password: string; token?: string }

const client = () => createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });

/** A confirmed user of the test project (supabase/test-project/e2e_setup.sql). New for every test, so tests do not share data. */
export async function newUser(label: string): Promise<User> {
  const email = `${label}-${randomBytes(6).toString("hex")}@e2e.meridian.test`, password = randomBytes(18).toString("base64url");
  const { data, error } = await client().rpc("e2e_create_user", { p_secret: process.env.E2E_SETUP_SECRET, p_email: email, p_password: password });
  if (error) throw new Error(`test user: ${error.message}`);
  return { id: data as string, email, password };
}

/** Talks to the database directly with the user's own password session, as an attacker or a second client would. */
export async function direct(user: User): Promise<SupabaseClient> {
  const sb = client();
  const { error } = await sb.auth.signInWithPassword({ email: user.email, password: user.password });
  if (error) throw new Error(`direct sign-in: ${error.message}`);
  return sb;
}

/** Talks to the database with the session that the browser already has: Supabase allows only a limited number of sign-ins per address. */
export function records(user: User): SupabaseClient {
  if (!user.token) throw new Error("records() needs a user from owner()");
  return createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_ANON_KEY!, { accessToken: async () => user.token! });
}
async function tokenOf(page: Page): Promise<string> {
  const parts = (await page.context().cookies()).filter((c) => /^sb-.*-auth-token(\.\d+)?$/.test(c.name)).sort((a, b) => a.name.localeCompare(b.name));
  const raw = parts.map((c) => decodeURIComponent(c.value)).join("");
  return JSON.parse(raw.startsWith("base64-") ? Buffer.from(raw.slice(7), "base64url").toString() : raw).access_token;
}

export async function signIn(page: Page, user: User, next = "") {
  await page.context().addCookies([{ name: "meridian_locale", value: "tr", url: "http://localhost:3212" }]);
  await page.goto(`/sign-in${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  await page.getByLabel(t.auth.email).fill(user.email);
  await page.getByLabel(t.auth.password, { exact: true }).fill(user.password);
  await page.getByRole("button", { name: t.auth.signIn, exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
}

/** Signs in and creates a company through the real onboarding page. */
/** Every company of these tests calls the app from its own address, as real ones do. Otherwise they share one limit per address. */
let caller = 0;
const address = () => `198.51.${process.pid % 250}.${++caller % 250}`; // a range reserved for examples
export async function ownAddress(page: Page): Promise<void> {
  const from = address();
  await page.route(`**://localhost:3212/api/**`, (r) => r.continue({ headers: { ...r.request().headers(), "x-forwarded-for": from } }));
}

export async function owner(page: Page, label: string, company: string): Promise<User> {
  await ownAddress(page);
  const user = await newUser(label);
  await signIn(page, user, "");
  await page.goto("/onboarding");
  await page.locator("input[name=name]").fill(company);
  await page.locator("input[name=countries][value=TR]").check();
  await page.getByRole("button", { name: t.onb.next }).click();
  await page.waitForURL("**/app/imports");
  await expect(page.getByText(company).first()).toBeVisible();
  user.token = await tokenOf(page);
  return user;
}

/** Mails that the app handed to the local mail server of these tests (stubs.mjs). */
export const mails = async (to: string): Promise<{ subject: string; text: string; replyTo: string | null }[]> =>
  (await fetch(`http://127.0.0.1:3213/mails?to=${encodeURIComponent(to)}`)).json();

export const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

export async function addInvoice(page: Page, v: { number: string; party: string; total: string; tax?: string; issue?: string; due?: string }, kind: "receivable" | "payable" = "receivable") {
  await page.goto(`/app/invoices?kind=${kind}&status=all`);
  await page.locator("input[name=number]").fill(v.number);
  await page.locator("input[name=party]").fill(v.party);
  if (v.issue) await page.locator("input[name=issueDate]").fill(v.issue);
  if (v.due) await page.locator("input[name=dueDate]").fill(v.due);
  await page.locator("input[name=total]").fill(v.total);
  if (v.tax) await page.locator("input[name=tax]").fill(v.tax);
  await page.getByRole("button", { name: t.forms.saveInvoice }).click();
  await expect(page.getByRole("row").filter({ hasText: v.number })).toBeVisible();
}

/** The code an authenticator app shows for this key (RFC 6238, SHA-1, six digits, 30 seconds). */
export function totp(secret: string, at = Date.now()): string {
  const bits = [...secret.replace(/\s/g, "").toUpperCase()].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** One-page PDF with real text. Positions are from the top left, in points. */
export function textPdf(items: [x: number, y: number, text: string][]): Buffer {
  const stream = items.map(([x, y, s]) => `BT /F1 10 Tf ${x} ${842 - y} Td (${s.replace(/[()\\]/g, "\\$&")}) Tj ET`).join("\n");
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const x = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
