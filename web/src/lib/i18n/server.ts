import "server-only";
import { cookies, headers } from "next/headers";
import { dictionaries, LOCALES, type Locale } from "./dictionaries";

export async function getLocale(): Promise<Locale> {
  const c = (await cookies()).get("meridian_locale")?.value;
  if ((LOCALES as readonly string[]).includes(c ?? "")) return c as Locale;
  // First visit, nothing chosen yet: the language the browser asks for first, when we have it.
  const first = ((await headers()).get("accept-language") ?? "").split(",")[0].trim().toLowerCase().split(/[-;]/)[0];
  return (LOCALES as readonly string[]).includes(first) ? (first as Locale) : "en";
}

export async function getDict() {
  const locale = await getLocale();
  return { locale, t: dictionaries[locale] };
}
