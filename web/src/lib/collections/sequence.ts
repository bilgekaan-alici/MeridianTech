/**
 * Which reminder would come next for a customer. It only suggests: a person writes, approves and sends every message,
 * and the database refuses one while a promise, a dispute or a stop is in the way (private.reminder_block).
 */
export const STAGES = ["before_due", "due_day", "early", "late"] as const;
export type Stage = (typeof STAGES)[number];
export const EARLY_DAYS = 14;
/** From this many days on, a person should talk to the customer; another standard e-mail is not suggested. */
export const PERSON_DAYS = 60;

export const stageOf = (daysOverdue: number): Stage => (daysOverdue < 0 ? "before_due" : daysOverdue === 0 ? "due_day" : daysOverdue <= EARLY_DAYS ? "early" : "late");

export interface SentReminder { customerId: string | null; stage: Stage | null; status: string; invoiceIds: string[] }
export type NextReminder =
  | { state: "stopped" | "promise" | "dispute" | "nothing" }
  | { state: "draft" | "ready" | "sent" | "person"; stage: Stage };

export function nextReminder(c: { customerId: string; stopped: boolean; free: { id: string; daysOverdue: number }[]; promised: number; disputed: number }, log: SentReminder[]): NextReminder {
  if (c.stopped) return { state: "stopped" };
  if (!c.free.length) return { state: c.promised ? "promise" : c.disputed ? "dispute" : "nothing" };
  const oldest = c.free.reduce((m, x) => (x.daysOverdue > m.daysOverdue ? x : m)), stage = stageOf(oldest.daysOverdue);
  const mine = log.filter((m) => m.customerId === c.customerId);
  if (mine.some((m) => m.status === "draft")) return { state: "draft", stage };
  if (oldest.daysOverdue > PERSON_DAYS) return { state: "person", stage };
  const done = mine.some((m) => m.stage === stage && (m.status === "accepted" || m.status === "sending") && m.invoiceIds.includes(oldest.id));
  return { state: done ? "sent" : "ready", stage };
}
