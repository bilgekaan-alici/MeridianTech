/**
 * One line of JSON per event, so that a hosting log or an alert rule can search it. Written to the server's own output only.
 * Texts are cleaned: no addresses, long numbers, keys or query strings, because an error text can quote what a person typed.
 */
type Fields = Record<string, string | number | boolean | null | undefined>;

export const clean = (s: string): string => s
  .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[address]")
  .replace(/\b(?:sk|rk|pk|whsec|sb_secret|sb_publishable)[_-][\w-]+/g, "[key]")
  .replace(/\beyJ[\w-]+(?:\.[\w-]+)*/g, "[token]")
  .replace(/\bTR\d{2}[\d ]{20,}/gi, "[iban]")
  .replace(/\?[^\s"']*/g, "")
  .replace(/(?<![\w-])\d[\d .,]{6,}\d(?![\w-])/g, "[number]")
  .slice(0, 300);

export function logEvent(level: "error" | "warn", event: string, fields: Fields = {}) {
  const line = JSON.stringify({ level, event, at: new Date().toISOString(), ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === "string" ? clean(v) : v])) });
  if (level === "error") console.error(line); else console.warn(line);
}
