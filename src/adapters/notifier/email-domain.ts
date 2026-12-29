import type { Result } from '@/lib/result'

/** One line the owner's web person adds where the domain is managed. */
export type DnsRecord = { type: string; name: string; value: string; priority: number | null; isFound: boolean }

export type EmailDomain = { id: string; isVerified: boolean; records: DnsRecord[] }

/** Proving that we may send from the business's own domain. Vendor-neutral, like `ChannelSender`. */
export type EmailDomains = {
  register(domain: string): Promise<Result<EmailDomain>>
  /** Asks the vendor to look at the domain again and reports what it knows now. */
  check(id: string): Promise<Result<EmailDomain>>
}
