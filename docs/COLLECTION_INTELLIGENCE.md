# Collection intelligence

Built and tested with fictional companies. It has not been used by a real company yet.

## The loop

overdue invoice → contact → promise → forecast → kept or missed → priority → approved reminder → outcome

Every step is a stored record, and every step that changes something writes an audit entry. Nothing in it changes an invoice, a payment or a bank line.

## Customer page (`/app/customers/[id]`, `collections/profile.ts`)

| Figure | Rule |
|---|---|
| Outstanding, overdue, overdue invoices | Open amounts today, converted at the latest stored rate. Records without a rate are counted on the page |
| Paid on time, average delay, issue to payment | Over fully paid invoices. Below 3 of them: "Insufficient historical data." |
| Promises not kept | Missed promises of all finished ones |
| Last payment | Latest payment that is not reversed |
| Share of receivables | This customer's open amount ÷ all open receivables |
| Payment score (`payment-score-v2`) | 100 − 40 × share of late invoices (since v2 also those overdue and still unpaid) − 1 per day of average delay (max 30) − 30 × share of promises not kept. Needs 3 paid invoices; the promise part needs 3 finished promises |

The page shows each part of the score, how many records are behind it, and links to them. The weights are a choice, not a measurement. **It is not a credit rating.**

## Daily worklist (`collections/priority.ts`, `collections-points-v2`)

Points: age of the oldest open invoice 20–55, share of receivables up to 30, late history 10, due soon 10, effect on a cash gap 10, broken promise 10 or 20.
An invoice under a promise or a dispute gives no points for age, because reminding is not the next step there. Without promises and disputes the result equals version 1.

Each entry shows why, the overdue amount, the invoices, the suggested next action, the responsible person and the next follow-up.

"Today" lists: money to check, promises due today, missed promises, follow-ups, drafts waiting for approval, and what changed since yesterday.

## Reminders

| Stage | When |
|---|---|
| Before due, due day | Within 7 days before, or on, the due date |
| Early | Up to 14 days overdue |
| Late | 15 to 60 days |
| A person | More than 60 days: no further mail is suggested |

1. The text comes from a template in Turkish or English. A person can edit it, or ask AI for an opening (see `AI_ARCHITECTURE.md`).
2. "Preview" stores a draft. Nothing is sent.
3. A person approves the version they see. Editing makes a new version, and an old approval does not count.
4. The database checks again for a stop, a dispute, a promise or a paid invoice, and only then returns the text to send.
5. The result (accepted or failed) is stored. "Accepted" means that the mail server took it, not that the customer read it.

There is no automatic sending and no schedule.

## Transactional or commercial

These are payment reminders about existing invoices. The Turkish regulation on commercial electronic messages
([Resmî Gazete, 15 July 2015](https://resmigazete.gov.tr/eskiler/2015/07/20150715-4.htm)) names collection and debt reminders among messages that need no prior consent,
**as long as they contain no advertising**. The form says so. MeridianTech sends no commercial messages and has no İYS connection.
It cannot stop a person from typing an advertisement into the text. This is not legal advice; a lawyer has to check it before customers use it, together with KVKK.

## Limits

- One currency total uses today's rate; amounts in the customer's currency are shown next to it.
- WhatsApp, SMS and calls are only recorded, not made.
- Replies are not read. Bounces that arrive later are not seen.
- No customer has used it. Whether the order of the list is right is not known.
