/** Turns an error of the collection functions (migration 028) into a text key of `loop.msg`. */
const RULES: [RegExp, string][] = [
  [/not a member/, "not_member"], [/invoice not open/, "invoice_closed"], [/invalid (promise|follow-up) date/, "bad_date"], [/exceeds open amount/, "too_much"], [/invalid amount/, "bad_amount"],
  [/date passed/, "date_passed"], [/not due/, "not_due"], [/reason required|outcome required/, "need_reason"], [/(promise|dispute|task) closed/, "closed"],
  [/reminders stopped/, "stopped"], [/invoice disputed/, "disputed"], [/promise in force/, "covered"], [/draft changed/, "changed"], [/draft not found/, "gone"], [/duplicate email/, "duplicate"], [/rate limited/, "rate_limited"], [/empty body/, "invalid"],
];
export function loopError(e: { code?: string; message?: string } | null): string {
  const hit = RULES.find(([re]) => re.test(e?.message ?? ""));
  if (hit) return hit[1];
  return e?.code === "42501" ? "forbidden" : e?.code === "23505" ? "duplicate" : e?.code === "23514" ? "invalid" : "failed";
}
