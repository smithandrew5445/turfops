// WHAT WE NEED FROM ANY ACCOUNTING SYSTEM (TURF-092), in our words. Amounts are decimal strings and
// dates are YYYY-MM-DD, so a half-finished check can be stored as JSON without losing a cent.

export type OwedInvoice = {
  id: string
  customerId: string
  customerName: string
  /** Null when the bookkeeper left it blank, which QuickBooks allows. */
  number: string | null
  sentOn: string
  dueOn: string | null
  /** What is still owed, after any part payment. */
  balance: string
}

export type AccountingCustomer = {
  id: string
  /** Set when this is a job under a customer, not a customer. */
  parentId: string | null
  name: string
  companyName: string | null
  contactName: string | null
  email: string | null
  phone: string | null
}

/** An invoice we had as unpaid that is no longer owed. `gone` means voided or deleted, not paid. */
export type SettledInvoice =
  | { id: string; outcome: 'paid'; paidOn: string | null; isPayment: boolean }
  | { id: string; outcome: 'gone' }

/** One complete look at the books. Only ever built from a check that finished. */
export type BooksSnapshot = {
  owed: OwedInvoice[]
  customers: AccountingCustomer[]
  settled: SettledInvoice[]
}
