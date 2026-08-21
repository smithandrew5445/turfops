// ADR-0004: the product name lives in exactly one place. Every screen, email template,
// PDF header, and page title imports from here. Nothing else hardcodes the name, so
// renaming at launch is a one-line edit rather than a 200-file find-and-replace.
export const brand = {
  name: 'TurfOps', // placeholder — will change
  legalName: 'TurfOps',
  supportEmail: 'support@example.com',
} as const
