import type { Workspace } from "./types";

/**
 * v4 (2026-12-22): a bank line whose text holds the full name of a customer or supplier counts as theirs, so an open invoice
 * is no longer counted again in the average of other money; payments to suppliers continue once a bill received today would be due;
 * transfers between own accounts are left out of the averages.
 * v2 (2026-12-19): a monthly payment that missed more than one cycle is treated as ended; the exchange-rate change also
 * applies to foreign-currency balances and run-rate flows; extra payment delays also move overdue invoices.
 * Forecasts saved under an older rule keep its name and are never recalculated.
 */
export const FORECAST_METHOD = "deterministic-13w-v4";
/** v5 (2026-12-22): the same projection, with receivables from promises, disputes and bank candidates (promiseExpectations); v3 was this on top of v2.
 * Shown next to v4 and never used in its place without saying so. */
export const PROMISE_METHOD = "deterministic-13w-v5";

/**
 * What a forecast was computed from, stored with the snapshot so it can be explained later
 * (and compared with a later one). Counts and dates only; no amounts or names.
 */
export function forecastInputs(ws: Workspace) {
  const maxDate = (xs: string[]) => xs.reduce<string | null>((m, x) => (m === null || x > m ? x : m), null);
  return {
    engine: FORECAST_METHOD,
    asOf: ws.asOf,
    transactions: ws.transactions.length,
    latestTransaction: maxDate(ws.transactions.map((t) => t.bookedOn)),
    invoices: ws.invoices.length,
    openInvoices: ws.invoices.filter((i) => i.status !== "paid" && i.status !== "void").length,
    payments: ws.payments.length,
    accounts: ws.accounts.length,
    fxRates: ws.rates.length,
    latestFxRate: maxDate(ws.rates.map((r) => r.rateDate)),
  };
}
