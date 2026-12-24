/** All monetary amounts are integer minor units (cents/kuruş). Never floats. */
export const CURRENCIES = ["USD", "EUR", "GBP", "TRY"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** ISO date string YYYY-MM-DD (calendar date, no time zone). */
export type ISODate = string;

export interface Money {
  amountMinor: number;
  currency: Currency;
}

export interface FinancialAccount {
  id: string;
  name: string;
  kind: "bank" | "cash" | "card" | "other";
  currency: Currency;
  openingBalanceMinor: number;
  openingBalanceDate: ISODate;
}

export interface Transaction {
  id: string;
  accountId: string | null;
  bookedOn: ISODate;
  direction: "inflow" | "outflow";
  amountMinor: number; // always > 0, sign comes from direction
  currency: Currency;
  category: string;
  counterparty: string | null;
  description: string | null;
  customerId?: string | null;
  supplierId?: string | null;
  isRecurring?: boolean;
  source: "manual" | "import" | "demo" | "api";
}

export interface Party {
  id: string;
  name: string;
  country: string | null;
  defaultCurrency: Currency | null;
  paymentTermsDays: number;
}
export interface Customer extends Party {
  contactName?: string | null;
  phone?: string | null;
  language?: "tr" | "en" | null;
  /** The customer asked for no reminders, or the owner stopped them. */
  remindersStoppedAt?: string | null;
  remindersStoppedReason?: string | null;
}
export type Supplier = Party;

export interface Invoice {
  id: string;
  kind: "receivable" | "payable";
  number: string;
  customerId: string | null;
  supplierId: string | null;
  issueDate: ISODate;
  dueDate: ISODate;
  currency: Currency;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  status: "draft" | "open" | "partially_paid" | "paid" | "void";
  voidedAt?: string | null;
  voidReason?: string | null;
}

export interface Payment {
  id: string;
  invoiceId: string;
  paidOn: ISODate;
  amountMinor: number;
  currency: Currency;
  /** Bank transaction this payment was reconciled to, if any. */
  transactionId?: string | null;
  /** Set when the payment was reversed (entered by mistake). Reversed payments never count. */
  reversedAt?: string | null;
  reversalReason?: string | null;
}

/** 1 unit of `base` = `rate` units of `quote`, valid from `rateDate`. */
export interface ExchangeRate {
  base: Currency;
  quote: Currency;
  rate: number;
  rateDate: ISODate;
  source: string;
  isSimulated: boolean;
}

export const CHANNELS = ["phone", "email", "meeting", "message", "other"] as const;
export type Channel = (typeof CHANNELS)[number];
export const CONTACT_OUTCOMES = ["reached", "no_answer", "promised", "disputed", "refused", "says_paid", "note"] as const;
export type ContactOutcome = (typeof CONTACT_OUTCOMES)[number];
export const DISPUTE_REASONS = ["price", "quality", "delivery", "missing_document", "already_paid", "other"] as const;
export const DISPUTE_OUTCOMES = ["will_pay", "reduced", "credit_note", "withdrawn"] as const;

/** What a customer said they would pay. The result is not stored: collections/promises.ts works it out from payments. */
export interface PaymentPromise {
  id: string; customerId: string; invoiceId: string;
  amountMinor: number; currency: Currency; promisedOn: ISODate; recordedOn: ISODate;
  /** Paid on the invoice when the promise was made; only money after that can keep it. */
  paidBeforeMinor: number;
  channel: Channel; note: string | null; responsibleId: string | null; replacesId: string | null;
  supersededAt: string | null; cancelledAt: string | null; cancelReason: string | null;
  /** A person looked at the account on this day and the money was not there. */
  checkedUnpaidOn: ISODate | null; createdAt: string;
}
export interface CollectionContact { id: string; customerId: string; invoiceId: string | null; channel: Channel; outcome: ContactOutcome; note: string | null; createdBy: string | null; createdAt: string }
export interface InvoiceDispute { id: string; customerId: string; invoiceId: string; reason: (typeof DISPUTE_REASONS)[number]; amountMinor: number | null; note: string | null; outcome: (typeof DISPUTE_OUTCOMES)[number] | null; openedAt: string; closedAt: string | null }
export interface CollectionTask { id: string; customerId: string; assignedTo: string | null; followUpOn: ISODate; note: string | null; status: "open" | "done"; doneAt: string | null }
export interface CollectionsData { promises: PaymentPromise[]; contacts: CollectionContact[]; disputes: InvoiceDispute[]; tasks: CollectionTask[] }

export interface Workspace {
  organization: {
    id: string;
    name: string;
    baseCurrency: Currency;
    isDemo: boolean;
    /** Caller's role in a connected workspace; absent for the demo. */
    role?: string;
    /** VKN/TCKN from settings, when entered. */
    taxId?: string | null;
  };
  asOf: ISODate;
  /** True when the `asOf` day is over (a report on a past date), so a month that ends on it is complete. */
  dayOver?: boolean;
  accounts: FinancialAccount[];
  transactions: Transaction[];
  customers: Customer[];
  suppliers: Supplier[];
  invoices: Invoice[];
  /** Every organization the signed-in user belongs to (for switching); absent in the demo. */
  memberships?: { orgId: string; name: string; role: string }[];
  /** Live payments only: every calculation uses these. */
  payments: Payment[];
  /** Reversed payments, kept for the invoice history; never counted. */
  reversedPayments?: Payment[];
  rates: ExchangeRate[];
  /** Promises, contacts, disputes and follow-ups. Absent when the database does not have these tables yet (migration 028). */
  collections?: CollectionsData;
}

/** Pointer from an insight to a concrete source record. */
export interface EvidenceRef {
  table: "transactions" | "invoices" | "payments" | "customers" | "suppliers" | "financial_accounts" | "exchange_rates" | "payment_promises";
  id: string;
  label: string;
  detail?: string;
}

/** Whether the current user may create or edit financial records (RLS enforces the same rule). */
export const canWrite = (ws: Workspace) => !ws.organization.isDemo && ["owner", "admin", "finance_manager"].includes(ws.organization.role ?? "");
