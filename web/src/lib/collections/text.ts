import { date, num } from "../format";
import { dictionaries, fill, type Locale } from "../i18n/dictionaries";
import type { CollectionReason } from "./priority";

/** Why a customer is on the collection list, with numbers in the reader's format. */
export function reasonText(r: CollectionReason, locale: Locale): string {
  const params = Object.fromEntries(Object.entries(r.params ?? {}).map(([k, v]) => [k, typeof v === "number" ? num(v, locale) : k === "date" ? date(v, locale) : v]));
  return fill(dictionaries[locale].coll.reasons[r.code], params);
}
