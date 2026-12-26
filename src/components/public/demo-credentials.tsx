// THE DEMO LOGINS, filled in by the landing page's buttons, so a visitor never copies one. Non-secret
// by design: `.example` is a reserved TLD (RFC 2606), so neither address can receive mail, and the
// seed creates both rows.
//
// The strings are literals here rather than imported from src/db/seed/accounts.ts on purpose.
// That module imports the Drizzle schema, and pulling the whole database schema into a public
// marketing route to read four strings is the wrong dependency direction. The duplication is the
// cost of that, and it is a real cost: if the seed's credentials change, this file must change
// with them. README.md § Demo data records the pairing in both directions.
//
// Roles are described by WHAT EACH ONE CAN SEE, because that difference is the interesting part
// of the build: crew money-blindness is enforced in the data layer (ADR-0013), not by hiding a
// column in a template.

type DemoRole = {
  /** The `?demo=` value the landing page's buttons pass to /sign-in to pre-fill this login. */
  key: 'office' | 'crew'
  role: string
  email: string
  password: string
  /** What signing in as this role actually shows. Verified against the route policy. */
  sees: string
}

export const DEMO_ACCOUNTS: readonly DemoRole[] = [
  {
    key: 'office',
    role: 'Office',
    email: 'demo.office@turfops.example',
    password: 'demo-office-2026',
    sees: 'Plan the day, follow both crews, open any property and see what it earns.',
  },
  {
    key: 'crew',
    role: 'Crew',
    email: 'demo.crew@turfops.example',
    password: 'demo-crew-2026',
    sees: 'Work a route from a phone: gate codes, times, materials, even with no signal. Never shows money.',
  },
]

/**
 * The demo login for a `?demo=` value, or undefined for anything else. Accepts `unknown` because
 * it is fed straight from a query string: an unrecognised or repeated value simply pre-fills
 * nothing.
 */
export function demoAccountFor(key: unknown): DemoRole | undefined {
  return DEMO_ACCOUNTS.find((account) => account.key === key)
}
