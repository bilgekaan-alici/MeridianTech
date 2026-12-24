import { expect, test } from "@playwright/test";
import { owner, records, t } from "./helpers";

/** A statement as Turkish banks write it: a title, separate debit and credit columns, a running balance and two equal fees. */
const statement = (name: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(
  "Hesap Hareketleri\nTarih;Açıklama;Borç;Alacak;Bakiye\n01/12/2026-09:10:00;Gelen havale;;12.500,00;22.500,00\n02/12/2026-10:00:00;EFT ücreti;6,50;;22.493,50\n02/12/2026-10:05:00;EFT ücreti;6,50;;22.487,00\n", "utf8") });

test("two bank accounts: debit and credit columns, equal fees, opening balance, nothing twice", async ({ page }) => {
  const user = await owner(page, "statement", "Ekstre Deneme Ltd");
  const sb = records(user);
  const load = async (name: string, account?: string) => {
    await page.goto("/app/imports");
    if (account) await page.getByLabel(t.imp.account).selectOption({ label: account });
    await page.locator("input[type=file]").setInputFiles(statement(name));
  };
  const commit = (n: number) => page.getByRole("button", { name: `${t.imp.commit} (${n})` });

  await load("banka-1.csv");
  await expect(page.getByText(/Bakiye sütunu satır satır tutuyor/)).toBeVisible();
  await commit(3).click();
  await expect(page.getByText(`3 ${t.imp.committed}`, { exact: false })).toBeVisible();
  const { data: first } = await sb.from("financial_accounts").select("id, organization_id, opening_balance_minor, opening_balance_date");
  expect(first).toMatchObject([{ opening_balance_minor: 1_000_000, opening_balance_date: "2026-12-01" }]);
  await load("banka-1.csv");
  await expect(commit(0)).toBeDisabled();

  const added = await sb.from("financial_accounts").insert({ organization_id: first![0].organization_id, name: "İkinci banka", kind: "bank", currency: "TRY", opening_balance_minor: 0, opening_balance_date: "2026-12-01" }).select("id").single();
  expect(added.error).toBeNull();
  await load("banka-2.csv", "İkinci banka (TRY)");
  await commit(3).click();
  await expect(page.getByText(`3 ${t.imp.committed}`, { exact: false })).toBeVisible();
  await load("banka-2.csv", "İkinci banka (TRY)");
  await expect(commit(0)).toBeDisabled();
  const { data: rows } = await sb.from("transactions").select("account_id, direction, amount_minor");
  expect(rows).toHaveLength(6);
  expect(rows!.filter((r) => r.account_id === added.data!.id && r.direction === "outflow" && r.amount_minor === 650)).toHaveLength(2);
});

test("one customer written in two ways stays one customer", async ({ page }) => {
  const user = await owner(page, "names", "Ünvan Deneme Ltd");
  const send = async (csv: string) => {
    await page.goto("/app/imports");
    await page.getByRole("button", { name: t.imp.modes.receivable }).click();
    await page.locator("input[type=file]").setInputFiles({ name: "faturalar.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
    await page.getByRole("button", { name: `${t.imp.commit} (1)` }).click();
    await expect(page.getByText(`1 ${t.imp.committed}`, { exact: false })).toBeVisible();
  };
  const head = "Fatura No;Müşteri;Fatura Tarihi;Genel Toplam\n";
  await send(`${head}A-1;Ege Lojistik A.Ş.;01.12.2026;1.000,00\n`);
  await send(`${head}A-2;EGE LOJİSTİK AŞ;02.12.2026;2.000,00\n`);
  const sb = records(user);
  expect((await sb.from("customers").select("name")).data).toEqual([{ name: "Ege Lojistik A.Ş." }]);
  expect((await sb.from("invoices").select("id")).data).toHaveLength(2);
});

test("a plain list without numbers is saved once, and read again without doubling", async ({ page }) => {
  const user = await owner(page, "plain", "Sade Liste Ltd");
  const load = async () => {
    await page.goto("/app/imports");
    await page.getByRole("button", { name: t.imp.modes.receivable }).click();
    await page.locator("input[type=file]").setInputFiles({ name: "alacak.csv", mimeType: "text/csv", buffer: Buffer.from("Müşteri;Tutar;Vade\nAli Ticaret;1.000,00;01.12.2026\nAli Ticaret;1.000,00;01.12.2026\nVeli Yapı;250,50;15.12.26\n", "utf8") });
    await page.getByLabel(t.imp.plain).check();
  };
  await load();
  await page.getByRole("button", { name: `${t.imp.commit} (3)` }).click();
  await expect(page.getByText(`3 ${t.imp.committed}`, { exact: false })).toBeVisible();
  await load();
  await expect(page.getByRole("button", { name: `${t.imp.commit} (0)` })).toBeDisabled();
  const { data } = await records(user).from("invoices").select("total_minor, issue_date, due_date").order("total_minor");
  expect(data).toEqual([{ total_minor: 25_050, issue_date: "2026-11-15", due_date: "2026-12-15" }, ...Array(2).fill({ total_minor: 100_000, issue_date: "2026-11-01", due_date: "2026-12-01" })]);
});
