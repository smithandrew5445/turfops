import type { Metadata } from 'next'

import { DocumentSection, PublicDocument } from '@/components/public/public-document'
import { LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { publicPageMetadata } from '../public-metadata'

// THE FAQ (TURF-074), written for the landing page's reader: a hiring manager or engineer deciding
// in a few minutes whether this is real. Owner's decision, 2026-09-22 — not a customer-service FAQ
// for the lawncare business, which has no public audience on this site yet.
//
// ANSWERS ARE PLAIN STRINGS, on purpose. The same text renders on the page and in the FAQPage
// structured data below; rich JSX answers would force a second, drifting copy for the JSON-LD.
//
// NO COUNTS IN HERE. Test totals, ADR counts and migration counts live on the landing page, where
// page-stats.test.ts derives them from source. A number typed into prose here would go stale
// silently — the landing page's "not built" list already did once (docs/session-handoff.md).
const QUESTIONS: readonly { id: string; question: string; answer: string }[] = [
  {
    id: 'real',
    question: 'Is this real software or a tutorial project?',
    answer: `Both halves are real. It is a portfolio piece, and it is also the software one lawncare, landscaping and snow-removal operation is being built to run on — which is why it models things tutorials skip: rain-skipped visits, overnight snow events, gate codes, crews helping each other mid-route, and money stored without floating point.`,
  },
  {
    id: 'try',
    question: 'How do I try it?',
    answer: `Use the demo logins on the home page. Sign in as Office to see the day board, property records and job costing; sign in as Crew to see the phone-sized route screen. The interesting contrast is that the crew screen cannot show money — prices are stripped on the server before the page is sent, not hidden in the layout.`,
  },
  {
    id: 'changes',
    question: 'Will my changes in the demo stick?',
    answer: `Until tonight. Everyone shares the same demo logins, and a scheduled job restores the sample data every night, so feel free to book, cancel, edit and upload. Please do not enter real personal information.`,
  },
  {
    id: 'stack',
    question: 'What is it built with?',
    answer: `Next.js 16 (App Router) and TypeScript in strict mode, Tailwind CSS, Postgres through Drizzle ORM, Better Auth for sign-in, Vitest and Playwright for tests, and S3-compatible object storage for photos. It builds to a standalone Docker image, so moving off the free hosting tier is a configuration change rather than a rewrite.`,
  },
  {
    id: 'crew-screen',
    question: 'Why does the crew screen look so different from the office screens?',
    answer: `Because it is used in different conditions. Crews work in direct sun, in gloves, and at 4am during snow events, often with no signal. So the crew screen is dark, high-contrast, has large touch targets, and keeps working offline — a completed stop tapped in a dead zone is queued on the device and sent when the connection returns. Office screens are dense desktop views.`,
  },
  {
    id: 'routing',
    question: 'Why is there no automatic route optimization?',
    answer: `Cost and honesty. Per-request routing APIs are the largest running cost in this kind of software, and for a small operation that already knows its streets they buy very little. The office orders each day's stops by hand instead, and that order flows straight to the crew screen.`,
  },
  {
    id: 'for-sale',
    question: 'Is it for sale, or going to become a product?',
    answer: `No. There is no signup, no pricing and no multi-tenancy, and none is planned. It is one operation's software that is built carefully enough to show someone.`,
  },
  {
    id: 'name',
    question: `Why is it called ${brand.name}?`,
    answer: `It is a placeholder. The name lives in exactly one configuration file, so the eventual rename is a one-line change rather than a search-and-replace across the codebase.`,
  },
  {
    id: 'tracking',
    question: 'Does this site track me?',
    answer: `No. There are no analytics, no advertising and no tracking cookies. The only cookie keeps you signed in to the demo. The privacy policy has the details.`,
  },
]

export const metadata: Metadata = publicPageMetadata({
  title: `Questions about ${brand.name}`,
  description: `Is ${brand.name} real software, how to try the demo, what it is built with, and why it makes the trade-offs it does.`,
  path: '/faq',
})

export default function FaqPage() {
  // schema.org FAQPage — lets a search result show these questions directly. Built from the same
  // array the page renders, so the two cannot disagree.
  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: QUESTIONS.map((q) => ({
      '@type': 'Question',
      name: q.question,
      acceptedAnswer: { '@type': 'Answer', text: q.answer },
    })),
  }

  return (
    <PublicDocument
      title="Questions"
      lede={`What people usually ask about ${brand.name} and its demo, answered directly.`}
    >
      <script
        type="application/ld+json"
        // The only dangerouslySetInnerHTML on a public page. Safe because every value is a string
        // literal in this file, and `<` is escaped so no answer could ever close the script tag.
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData).replace(/</g, '\\u003c'),
        }}
      />

      {QUESTIONS.map((q) => (
        <DocumentSection key={q.id} id={q.id} title={q.question}>
          <p>{q.answer}</p>
        </DocumentSection>
      ))}

      <LinkButton href="/sign-in" variant="accent" size="field-lg" block className="text-xl">
        Sign in to the demo
      </LinkButton>
    </PublicDocument>
  )
}
