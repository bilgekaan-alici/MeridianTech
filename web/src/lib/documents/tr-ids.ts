/** Turkish tax identifiers and e-Fatura numbering — format and checksum checks only (no registry lookup). */

/** Vergi Kimlik Numarası (10 digits) — GİB check-digit algorithm. */
export function isValidVkn(v: string): boolean {
  if (!/^\d{10}$/.test(v)) return false;
  const d = [...v].map(Number);
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const tmp = (d[i] + 9 - i) % 10;
    let p = (tmp * 2 ** (9 - i)) % 9;
    if (tmp !== 0 && p === 0) p = 9;
    sum += p;
  }
  return (10 - (sum % 10)) % 10 === d[9];
}

/** T.C. Kimlik Numarası (11 digits) — public check-digit rules. */
export function isValidTckn(v: string): boolean {
  if (!/^[1-9]\d{10}$/.test(v)) return false;
  const d = [...v].map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return d[9] === d10 && d[10] === d11;
}

/** GİB invoice number: 3-character prefix + 4-digit year + 9-digit sequence (16 characters). */
export function eInvoiceNumberYear(n: string): number | null {
  const m = /^[A-Z0-9]{3}(\d{4})\d{9}$/.exec(n);
  return m ? Number(m[1]) : null;
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/** Decimal string from XML ("1180.5", "-3.00") → integer minor units, without floating point. */
export function decimalToMinor(s: string | number | null | undefined): number | null {
  if (s === null || s === undefined) return null;
  const str = String(s).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(str);
  if (!m) return null;
  const frac = (m[3] ?? "").padEnd(3, "0");
  let minor = Number(m[2]) * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) minor += 1; // half-up on the third decimal
  if (!Number.isSafeInteger(minor)) return null;
  return m[1] ? -minor : minor;
}
