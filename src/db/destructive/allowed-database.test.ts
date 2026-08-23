import { describe, expect, it } from 'vitest'

import { assertDisposableDatabase, describeDatabaseTarget } from './allowed-database'

// The refusals are the tests that matter. A guard whose only proven behaviour is "lets the right
// database through" is a guard nobody has checked, and the cost of it being wrong is the owner's
// data (docs/tickets/TURF-036).

describe('describeDatabaseTarget', () => {
  it('refuses the business database by name', () => {
    const target = describeDatabaseTarget('postgres://postgres:postgres@localhost:5432/turfops')

    expect(target.isDisposable).toBe(false)
    expect(target.name).toBe('turfops')
  })

  it('explains which database it refused and what to do instead', () => {
    const target = describeDatabaseTarget('postgres://localhost:5432/turfops')

    // A refusal that does not name the database it refused sends the reader to read this file.
    expect(target.isDisposable ? '' : target.reason).toContain('"turfops"')
    expect(target.isDisposable ? '' : target.reason).toContain('turfops_demo')
  })

  it('allows the demo database', () => {
    const target = describeDatabaseTarget('postgres://postgres:postgres@localhost:5432/turfops_demo')

    expect(target).toEqual({ isDisposable: true, name: 'turfops_demo' })
  })

  it.each(['turfops_test', 'turfops_e2e', 'turfops_scratch'])('allows %s', (name) => {
    expect(describeDatabaseTarget(`postgres://localhost:5432/${name}`).isDisposable).toBe(true)
  })

  it('allows a scratch copy by suffix, so a pg_dump restore target needs no code edit', () => {
    const target = describeDatabaseTarget('postgres://localhost:5432/turf036_verify_scratch')

    expect(target).toEqual({ isDisposable: true, name: 'turf036_verify_scratch' })
  })

  it('allows the restore-check target, and refuses the business database it restores FROM', () => {
    // TURF-043. `scripts/restore-check.ts` drops and recreates `turfops_restore_scratch` on every
    // run, and it checks the target through THIS guard rather than a second weaker copy — which is
    // what the ticket asked for, and what stops a typo aiming a DROP DATABASE at the live data.
    //
    // Asserted here rather than in the script because the script's own guard failing is not
    // something a test can safely provoke: the failure mode under test is "it dropped the wrong
    // database".
    expect(describeDatabaseTarget('postgres://localhost:5432/turfops_restore_scratch')).toEqual({
      isDisposable: true,
      name: 'turfops_restore_scratch',
    })
    // The source of a backup is the database that must NEVER be a restore target.
    expect(describeDatabaseTarget('postgres://localhost:5432/turfops').isDisposable).toBe(false)
  })

  it('accepts the postgresql:// spelling', () => {
    expect(describeDatabaseTarget('postgresql://localhost:5432/turfops_demo').isDisposable).toBe(true)
  })

  it('refuses a name that merely CONTAINS a disposable word', () => {
    // `turfops_demo_live` is not a demo database — the suffix rule is anchored for exactly this
    // case, because "contains" is how a production database ends up matching.
    expect(describeDatabaseTarget('postgres://localhost:5432/turfops_demo_live').isDisposable).toBe(false)
    expect(describeDatabaseTarget('postgres://localhost:5432/demo_turfops').isDisposable).toBe(false)
  })

  it('refuses a name differing only in case, because Postgres would not fold it', () => {
    expect(describeDatabaseTarget('postgres://localhost:5432/TURFOPS_DEMO').isDisposable).toBe(false)
  })

  it('refuses when DATABASE_URL is unset or blank', () => {
    expect(describeDatabaseTarget(undefined).isDisposable).toBe(false)
    expect(describeDatabaseTarget('   ').isDisposable).toBe(false)
  })

  it('refuses a non-Postgres URL', () => {
    expect(describeDatabaseTarget('mysql://localhost:3306/turfops_demo').isDisposable).toBe(false)
  })

  it('refuses an unparseable URL rather than guessing a name from it', () => {
    expect(describeDatabaseTarget('not a url at all').isDisposable).toBe(false)
  })

  it('refuses a URL naming no database', () => {
    expect(describeDatabaseTarget('postgres://localhost:5432/').isDisposable).toBe(false)
    expect(describeDatabaseTarget('postgres://localhost:5432').isDisposable).toBe(false)
  })

  it('compares the DECODED name, so an escaped separator cannot smuggle a suffix', () => {
    // "turfops%5Fdemo" decodes to turfops_demo and is genuinely that database.
    expect(describeDatabaseTarget('postgres://localhost:5432/turfops%5Fdemo').isDisposable).toBe(true)
    // Query strings and options must not be read as part of the name.
    expect(
      describeDatabaseTarget('postgres://localhost:5432/turfops?options=-c%20search_path=x_demo').isDisposable,
    ).toBe(false)
  })
})

describe('assertDisposableDatabase', () => {
  it('throws on the business database', () => {
    expect(() => assertDisposableDatabase('postgres://localhost:5432/turfops')).toThrow(/Refusing to run/)
  })

  it('returns the name of a disposable database', () => {
    expect(assertDisposableDatabase('postgres://localhost:5432/turfops_demo')).toBe('turfops_demo')
  })
})
