import { Panel, PanelBody, PanelHeader } from '@/components/ui/panel'

// THE CREDENTIALS ARE ON THE PAGE, not in the README, because the reader is a hiring manager
// with the tab already open and no reason to go looking. Non-secret by design: `.example` is a
// reserved TLD (RFC 2606), so neither address can receive mail, and the seed creates both rows.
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
    sees: 'The property record — scope, gate codes, standing crew notes, service history, and money.',
  },
  {
    key: 'crew',
    role: 'Crew',
    email: 'demo.crew@turfops.example',
    password: 'demo-crew-2026',
    sees: 'The day’s route on a phone-sized screen. It structurally cannot show money: financial fields are stripped server-side before the payload leaves.',
  },
]

function Credential({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span className="w-20 shrink-0 text-sm text-ink-subtle">{label}</span>
      {/*
        `select-all` so one tap or click grabs the whole value — a password with a hyphen in it
        is exactly what a double-click selects only half of.
      */}
      <code className="font-mono text-base break-all text-ink select-all">{value}</code>
    </div>
  )
}

/**
 * The demo login for a `?demo=` value, or undefined for anything else. Accepts `unknown` because
 * it is fed straight from a query string: an unrecognised or repeated value simply pre-fills
 * nothing.
 */
export function demoAccountFor(key: unknown): DemoRole | undefined {
  return DEMO_ACCOUNTS.find((account) => account.key === key)
}

export function DemoCredentials() {
  return (
    <Panel>
      <PanelHeader as="h3" title="Demo logins" />
      <PanelBody className="space-y-5 py-4">
        {DEMO_ACCOUNTS.map((r) => (
          <div key={r.role} className="space-y-1.5">
            <p className="font-display text-base font-bold tracking-tight text-ink">{r.role}</p>
            <Credential label="Email" value={r.email} />
            <Credential label="Password" value={r.password} />
            <p className="pt-0.5 text-base text-ink-muted">{r.sees}</p>
          </div>
        ))}
      </PanelBody>
    </Panel>
  )
}
