// ADR-0004: the product name lives in exactly one place. Every screen, email template,
// PDF header, and page title imports from here. Nothing else hardcodes the name, so
// renaming at launch is a one-line edit rather than a 200-file find-and-replace.
export const brand = {
  name: 'TurfOps', // placeholder — will change
  legalName: 'TurfOps',
  /**
   * Public contact on /privacy and /terms (TURF-075). A forwarding alias on the owner's domain, not
   * an inbox: ImprovMX forwards it, and where it lands is changed in ImprovMX's dashboard with no
   * code change and no record of the destination in this repo or in public DNS. Not tied to the
   * product name, so it survives the rename.
   */
  supportEmail: 'support@andrewsmithdev.com',
  /**
   * The number a crew radios when a write is permanently rejected (TURF-013).
   *
   * A `tel:` link, not an email address: the crew is standing at an address holding a tablet
   * that has just told them the office refused their completion, and the only useful next step
   * is a voice call. It lives here rather than in the component for the same reason the name
   * does (ADR-0004) — it is one edit at launch, not a find-and-replace across error states.
   */
  officePhone: '+13175550188', // placeholder — will change
  officePhoneLabel: '(612) 555-0188',
} as const
