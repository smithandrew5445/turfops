import { readFileSync } from 'node:fs'

import { expect, type Page } from '@playwright/test'

// AN AUTOMATED WCAG CHECK FOR A RENDERED PAGE.
//
// Injects axe-core and fails on any WCAG 2.0/2.1/2.2 A or AA violation. Added 2026-12-22 after the
// first scan found the subtle text colour at 3.6:1 on every office screen, small contact links, and a
// malformed definition list on the landing page. docs/standards.md has always asked for WCAG AA;
// nothing measured it until then.
//
// What it does not do: axe finds roughly a third of real accessibility problems. It cannot judge
// whether alt text is accurate, whether focus order makes sense, or whether a screen reader user can
// finish a task. Those still need a person with a keyboard and a screen reader.

const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')

const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

type Violation = { id: string; impact: string | null; help: string; nodes: { target: unknown[] }[] }

export async function expectNoAxeViolations(page: Page, label: string): Promise<void> {
  await page.waitForLoadState('networkidle')
  await page.addScriptTag({ content: AXE_SOURCE })
  const violations = await page.evaluate(async (tags) => {
    const axe = (window as unknown as { axe: { run: (context: Document, options: unknown) => Promise<{ violations: Violation[] }> } }).axe
    const result = await axe.run(document, { runOnly: { type: 'tag', values: tags } })
    return result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.map((node) => ({ target: node.target })),
    }))
  }, WCAG_AA)

  const summary = violations.map(
    (violation) =>
      `${violation.impact ?? 'unknown'} ${violation.id}: ${violation.help} (${violation.nodes.length}), e.g. ` +
      violation.nodes.slice(0, 3).map((node) => node.target.join(' ')).join(' | '),
  )
  expect(summary, `WCAG A/AA violations on ${label}`).toEqual([])
}
