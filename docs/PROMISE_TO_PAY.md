# Promise to pay

Code: `web/src/lib/collections/promises.ts`, migration `20261221000028_collections_loop.sql`.

A promise stores the customer, invoice, amount, currency, promised day, day it was recorded, amount already paid then, channel, note and responsible person.
One entry can cover several invoices; each invoice gets its own row, and all are saved or none.

## The status is calculated, not stored (AD-02)

| Status | When |
|---|---|
| Pending | The day has not passed and nothing was paid since |
| Partly kept | Part of it was paid in time |
| Kept | The amount was paid within 3 days after the promised day |
| Not kept | The day and the 3 days have passed, and newer bank data or a person confirms that the money is missing |
| Bank data missing | The day has passed, but the records contain nothing newer. MeridianTech asks; it does not accuse the customer |
| Cancelled, moved | A person did this before the day passed. The old promise stays in the history |

If a late bank import shows that the payment was on time, the status corrects itself.

## Rules kept by the database

- Only owner, admin and finance manager can write, and only in their own organization.
- The promises for an invoice cannot exceed its open amount. The same day twice is refused.
- A promise whose day has passed cannot be cancelled or moved, so a broken one cannot be hidden.
- There is no direct insert, update or delete on the table; every change goes through a function that writes the audit log.
- Payments count from the oldest promise on, each payment once. Reversed payments do not count.

## What a missed promise does

It appears under "Today", raises the priority, creates a risk with its evidence, counts in the payment score, and in the forecast view with promises the amount
loses its date until there is a new one. The suggested action is a new promise or a call. **No message is sent.**

## Limits

- The 3 days are fixed.
- A promise for a sum "on account" has to be split over invoices by the person who records it.
