import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDict } from "@/lib/i18n/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { CURRENCIES } from "@/lib/finance/types";

const SIZES = ["1-10", "11-50", "51-250", "250+"];
const INDUSTRIES = ["Wholesale", "Manufacturing", "Export / Trade", "B2B SaaS", "Professional services", "E-commerce", "Other"];
const COUNTRIES = ["US", "GB", "DE", "NL", "FR", "ES", "TR", "Other"];
const OBJECTIVES = ["Faster collections", "Cash runway visibility", "FX exposure control", "Scenario planning", "Board reporting"];

const Schema = z.object({
  name: z.string().trim().min(2).max(120),
  size: z.enum(SIZES as [string, ...string[]]),
  industry: z.enum(INDUSTRIES as [string, ...string[]]),
  currency: z.enum(CURRENCIES),
  countries: z.array(z.enum(COUNTRIES as [string, ...string[]])).min(1),
  objectives: z.array(z.enum(OBJECTIVES as [string, ...string[]])),
  start: z.enum(["import", "demo"]),
});

async function createOrg(fd: FormData) {
  "use server";
  const parsed = Schema.safeParse({
    name: fd.get("name"), size: fd.get("size"), industry: fd.get("industry"), currency: fd.get("currency"),
    countries: fd.getAll("countries"), objectives: fd.getAll("objectives"), start: fd.get("start"),
  });
  if (!parsed.success) redirect(`/onboarding?error=${fd.getAll("countries").length ? "invalid" : "country"}`);
  if (parsed.data.start === "demo" || !isSupabaseConfigured()) redirect("/app");
  const { supabaseServer } = await import("@/lib/supabase/server");
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect("/sign-in");
  // The database copies the e-mail from the auth account; an existing row is left as it is.
  await sb.from("users").upsert({ id: user.id, email: user.email! }, { onConflict: "id", ignoreDuplicates: true });
  const d = parsed.data;
  const { error } = await sb.from("organizations").insert({ name: d.name, base_currency: d.currency, company_size: d.size, industry: d.industry, countries: d.countries, objectives: d.objectives, created_by: user.id });
  if (error) redirect("/onboarding?error=failed");
  redirect("/app/imports");
}

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const [{ t, locale }, sp] = await Promise.all([getDict(), searchParams]);
  const o = t.onb;
  const field = "mt-1 w-full rounded border border-line bg-surface px-3 py-2 text-sm";
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <Link href="/" className="display text-xl tracking-[0.02em] text-gold">MeridianTech</Link>
      <h1 className="display mt-6 text-3xl">{o.title}</h1>
      {!isSupabaseConfigured() && <p className="mt-3 rounded bg-gold-soft px-3 py-2 text-sm">{t.auth.notConfigured}</p>}
      {sp.error && <p role="alert" className="mt-3 text-sm text-neg">{sp.error === "failed" ? o.failed : sp.error === "country" ? o.needCountry : o.error}</p>}
      <form action={createOrg} className="mt-8 space-y-5 rounded-lg border border-line bg-surface p-6 text-sm">
        <label className="block">{o.name}<input name="name" required minLength={2} maxLength={120} className={field} /></label>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="block">{o.size}<select name="size" className={field}>{SIZES.map((s) => <option key={s}>{s}</option>)}</select></label>
          <label className="block">{o.industry}<select name="industry" className={field}>{INDUSTRIES.map((s) => <option key={s} value={s}>{(o.industries as Record<string, string>)[s] ?? s}</option>)}</select></label>
          <label className="block">{o.currency}<select name="currency" defaultValue={locale === "tr" ? "TRY" : undefined} className={field}>{CURRENCIES.map((s) => <option key={s}>{s}</option>)}</select>
            <span className="mt-1 block text-[11px] text-muted">{o.currencyHelp}</span></label>
        </div>
        <fieldset><legend>{o.countries}</legend>
          <div className="mt-2 flex flex-wrap gap-3">{COUNTRIES.map((c) => <label key={c} className="flex items-center gap-1"><input type="checkbox" name="countries" value={c} defaultChecked={locale === "tr" && c === "TR"} />{(o.countryNames as Record<string, string>)[c] ?? c}</label>)}</div></fieldset>
        <fieldset><legend>{o.objectives}</legend>
          <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">{OBJECTIVES.map((c) => <label key={c} className="flex items-center gap-2"><input type="checkbox" name="objectives" value={c} />{(o.objectiveNames as Record<string, string>)[c] ?? c}</label>)}</div></fieldset>
        <fieldset><legend>{o.start}</legend>
          <div className="mt-2 space-y-1">
            <label className="flex items-center gap-2"><input type="radio" name="start" value="import" defaultChecked />{o.startImport}</label>
            <label className="flex items-center gap-2"><input type="radio" name="start" value="demo" />{o.startDemo}</label>
          </div></fieldset>
        <button className="rounded bg-gold px-5 py-2 font-medium text-navy">{o.next}</button>
      </form>
    </div>
  );
}
