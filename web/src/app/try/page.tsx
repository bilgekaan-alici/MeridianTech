import type { Metadata } from "next";
import Link from "next/link";
import { getDict } from "@/lib/i18n/server";
import { LocaleSwitch } from "@/components/shell";
import { tryText } from "@/lib/try/text";
import { TryFile } from "./try-file";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getDict();
  return { title: `${tryText[locale].title} · MeridianTech`, description: tryText[locale].intro };
}

/** Works without an account and without a database: nothing on this page reads or writes one. */
export default async function TryPage() {
  const { t, locale } = await getDict(), l = tryText[locale];
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <header className="no-print mb-10 flex items-center justify-between">
        <Link href="/" className="display text-xl tracking-[0.02em] text-gold">MeridianTech</Link>
        <div className="flex items-center gap-4 text-sm"><Link href="/sign-in" className="text-muted hover:text-ink">{t.auth.signIn}</Link><LocaleSwitch locale={locale} /></div>
      </header>
      <main>
        <div className="no-print mb-6 max-w-3xl">
          <h1 className="display text-3xl sm:text-4xl">{l.title}</h1>
          <p className="mt-3 text-muted">{l.intro}</p>
        </div>
        <TryFile t={t} locale={locale} />
      </main>
    </div>
  );
}
