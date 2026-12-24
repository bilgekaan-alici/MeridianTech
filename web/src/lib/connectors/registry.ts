/**
 * What works with each program today, and what a live connection would need. Checked on 2026-12-22 on the providers' own pages
 * (docs/INTEGRATIONS.md). Nothing here is connected live. Change an entry only when a connection was tried with the real provider.
 */
export type FileSupport = "file" | "xml" | "none";
export type LiveState = "application" | "unknown" | "licensed" | "varies";
export interface Program { key: string; name?: string; now: FileSupport; live: LiveState }

export const PROGRAMS: Program[] = [
  { key: "parasut", name: "Paraşüt", now: "file", live: "application" },
  { key: "logo", name: "Logo İşbaşı", now: "file", live: "unknown" },
  { key: "mikro", name: "Mikro", now: "file", live: "application" },
  { key: "kolaybi", name: "KolayBi", now: "file", live: "application" },
  { key: "bizimhesap", name: "Bizim Hesap", now: "file", live: "unknown" },
  { key: "bank", now: "file", live: "licensed" },
  { key: "einvoice", now: "xml", live: "varies" },
  { key: "marketplace", now: "none", live: "varies" },
];
