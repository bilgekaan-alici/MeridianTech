import type { Risk } from "./engine";
import type { EvidenceRef } from "../finance/types";

export const RISK_ENGINE_VERSION = "risk-rules-v3";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID.test(s);

/**
 * Stable identity of a risk across scans: the rule plus its textual subject
 * (customer, supplier, category, currency). Numeric parameters (days, %,
 * counts) change from scan to scan and are deliberately excluded, so a
 * re-scan updates the same register entry instead of creating a duplicate.
 */
export function riskFingerprint(r: Pick<Risk, "ruleKey" | "titleParams">): string {
  const subject = Object.entries(r.titleParams)
    .filter(([, v]) => typeof v === "string")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${String(v).trim().toLowerCase()}`)
    .join("&");
  return subject ? `${r.ruleKey}:${subject}` : r.ruleKey;
}

/** Evidence that can be stored: only references to real database rows (uuid ids). */
export const persistableEvidence = (refs: EvidenceRef[]) => refs.filter((e) => isUuid(e.id));
