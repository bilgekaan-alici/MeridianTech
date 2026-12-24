import type { Workspace } from "../finance/types";
import type { CollectionItem } from "./priority";
import { remindable } from "./priority";
import { nextReminder, type SentReminder } from "./sequence";

/** "5000,00" / "5000.00": what parseAmount reads back without doubt. */
export const amountInput = (minor: number, locale: string) => (minor / 100).toFixed(2).replace(".", locale === "tr" ? "," : ".");

export const reminderFor = (ws: Workspace, item: CollectionItem, log: SentReminder[]) => nextReminder({
  customerId: item.customerId, stopped: !!ws.customers.find((c) => c.id === item.customerId)?.remindersStoppedAt, free: remindable(item),
  promised: item.invoices.filter((i) => i.cover === "promise").length, disputed: item.invoices.filter((i) => i.cover === "dispute").length,
}, log);
