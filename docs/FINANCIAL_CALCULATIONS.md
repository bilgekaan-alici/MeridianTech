# Financial calculations

Code: `web/src/lib/finance`. Amounts are whole numbers of the smallest unit (kuruş, cent) with a currency, stored as `bigint`. Averages and exchange rates
use floating point and each result is rounded to the smallest unit.

Five kinds of data are kept apart: **raw** (original file), **normalized** (bank lines, invoices, payments), **calculated** (this page),
**forecast** (saved snapshots with method and assumptions), **AI text** (never the source of a figure).

| Figure | Formula |
|---|---|
| Account balance | Opening balance + inflows − outflows from the opening date to today |
| Cash | Sum of the balances in the organization's currency |
| Open amount of an invoice | Total − payments that are not reversed, never below 0. Void and draft count as 0 |
| Overdue | Open and the due date is before today. Groups: 1-30, 31-60, 61-90, over 90 days |
| Net burn | Average monthly outflow − inflow over the last 3 complete months, at least 0. Months before the first record are left out |
| Runway | Cash ÷ net burn. "Not burning" if net burn is 0; "unknown" without a complete month |
| Expected in or out, 30 days | Open amounts due within 30 days, including overdue ones |
| A customer's usual delay | Average of (last payment date − due date) over fully paid invoices |
| Exchange | Latest stored rate on or before the date, never a later one. If none exists, the record is left out and counted on the screen |

## 13-week projection (`twin.ts`)

Opening cash, then for each week:

- open receivables at the due date + the customer's usual delay; overdue ones in week 1
- open payables at the due date
- monthly repeating payments: at least 3 times, 25 to 35 days apart on average, amounts within 15%. Not projected once more than one expected payment is missing
- the weekly average of each customer's collections over 91 days, from the week in which a bill issued today could be paid
- the weekly average paid to each supplier over 91 days, from the week in which a bill received today would be due
- the weekly average of all other movements over 91 days

A bank line without a customer or supplier counts as theirs when their full name is in its text (`parties.ts`). Transfers between own accounts are left out here, in
the monthly figures and in the reports (`transfers.ts`): same amount and currency, two accounts, at most 3 days apart, and a word such as "virman" or the company's own name.

A second method that uses promises is shown next to it on the twin page and can be saved: `FORECAST_EVALUATION.md`.

Scenarios change these parts: revenue, costs, delays, new staff (monthly cost × 12 ÷ 52 a week), exchange rates, financing. The optimistic and pessimistic
presets are fixed assumptions, not predictions. "What drives the difference" runs each assumption alone; what remains is shown as "combined".

## Comparing methods (Models page)

Weekly net cash of complete weeks. The last fifth (at least 4 weeks) is held back; average, 4-week average and smoothing are compared by mean absolute
error. Weeks before the first record are left out, and below 8 weeks the page says there is not enough data.

## Matching and collections

Both are point systems, explained on the screen, and **not probabilities**. Matching: invoice number in the text 0.40, exact amount 0.35, recorded payment 0.30,
several invoices together 0.30, name up to 0.25, smaller amount 0.10, near the due date 0.05; below 0.45 nothing is proposed, and a person approves each one.
Collections: age up to 55, share of receivables up to 30, 10 each for late history, due soon and effect on cash, and 10 or 20 for broken promises.
Invoices under a promise or a dispute give no points for age. Payment score and worklist: `COLLECTION_INTELLIGENCE.md`; statuses of a promise: `PROMISE_TO_PAY.md`.

Days of sales in receivables: open receivables ÷ invoices of the last 90 days × 90. "n days sooner" = n × average daily sales, once, with unchanged sales.

## Tests

`engine.test.ts`, `figures.test.ts` (against a separate calculation), `void.test.ts`, `backtest.test.ts`, `scale.test.ts`, `matcher` and import tests,
and database tests for payments, reversals and overpayments.

**Not covered:** tax returns, accounting entries, inflation accounting. These figures do not replace an accountant.
