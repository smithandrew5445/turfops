import type { Metadata } from 'next'

import { DocumentSection, PublicDocument } from '@/components/public/public-document'
import { brand } from '@/config/brand'
import { LEGAL_LAST_UPDATED } from '@/config/site'
import { publicPageMetadata } from '../public-metadata'

// THE PRIVACY POLICY (TURF-074) — for the PUBLIC DEMO, which is the only thing a stranger can
// reach. Scoped that way on the owner's decision (2026-09-22): the business deployment's customers
// (addresses, gate codes, photos of their property) are a different audience with different data,
// and a policy for them needs the owner's facts and a lawyer's read, not this page.
//
// EVERY CLAIM HERE WAS CHECKED AGAINST THE CODE, not written from a template, because a privacy
// policy that promises what the software does not do is worse than none. Where each one comes from:
//
//   - IP + user agent on the session row       → src/db/schema/auth.ts (sessions.ip_address)
//   - 30-day rolling session                   → src/auth/config.ts SESSION_DURATION_MS
//   - expired sessions pruned nightly          → src/app/api/cron/reset-demo/route.ts
//   - rate limits keyed on IP                  → src/lib/http/client-ip.ts rateLimitKeyForRequest
//   - demo rows reset nightly, OBJECTS KEPT    → src/db/destructive/demo-reset.ts (orphaned objects)
//   - one strictly-necessary cookie            → src/auth/config.ts SESSION_COOKIE_NAME
//   - on-device storage for offline crew work  → src/offline/outbox-store.ts, public/sw.js
//   - fonts self-hosted, no third-party calls  → src/app/layout.tsx (next/font)
//   - NO geocoding disclosure: the Census adapter exists but has no caller yet. When it gets one,
//     property addresses leave for the US Census Bureau and this page must say so.
//
// Change any of those and this page changes in the same commit, with LEGAL_LAST_UPDATED.

export const metadata: Metadata = publicPageMetadata({
  title: `Privacy policy — ${brand.name}`,
  description: `What the ${brand.name} public demo collects, why, how long it keeps it, and what it never does. No analytics, no advertising, one cookie.`,
  path: '/privacy',
})

export default function PrivacyPage() {
  return (
    <PublicDocument
      title="Privacy policy"
      lede={`The short version: ${brand.name} runs no analytics and no advertising, sets one cookie that exists only to keep you signed in, and wipes what you type into the demo every night.`}
      lastUpdated={LEGAL_LAST_UPDATED}
    >
      <DocumentSection id="scope" title="What this covers">
        <p>
          This policy covers this website: the public demonstration of {brand.name}, including the
          landing page, these information pages, and the demo app you can sign into with the
          shared logins on the home page. It is operated by {brand.legalName} (“we”).
        </p>
        <p>
          The demo is a portfolio piece. It is not a service you sign up for, and there is no way to
          create a personal account on it.
        </p>
      </DocumentSection>

      <DocumentSection id="collect" title="What we collect">
        <p>
          <strong>If you only read the public pages,</strong> we collect nothing ourselves. Our
          hosting provider keeps standard server logs (IP address, browser, the page requested, and
          the time) to operate and secure the service.
        </p>
        <p>
          <strong>If you sign in to the demo,</strong> we record a session: which demo account was
          used, when it expires, and the IP address and browser user agent it signed in from. That
          is kept for security review — spotting a login from somewhere unexpected — and not to
          profile anyone.
        </p>
        <p>
          <strong>Sign-in attempts and photo uploads are rate-limited by IP address.</strong> A
          short-lived counter stops password guessing and upload floods. It holds a count and a
          timestamp, not a history of what you did.
        </p>
        <p>
          <strong>Anything you type or upload in the demo</strong> — a customer name, a note, a
          photo — is stored so the app can work, and is visible to every other visitor using the
          same shared login until the nightly reset. The reset deletes it, including the image files
          of uploaded photos; a file uploaded within the hour before a reset is deleted the night
          after. Please do not enter real personal information or upload photos of real people or
          real property.
        </p>
      </DocumentSection>

      <DocumentSection id="cookies" title="Cookies and on-device storage">
        <p>
          We set <strong>one cookie</strong>: a session cookie that keeps you signed in. It is
          strictly necessary for the demo to work, it is only set when you sign in, and it is not
          used for tracking. That is why this site shows no cookie banner — there is nothing
          optional to consent to.
        </p>
        <p>
          The crew screen is built to work offline, so if you open it your browser may store that
          day’s route and any unsent work in its own storage (a service worker cache and
          IndexedDB). That data stays on your device. Clearing your browser’s site data removes it.
        </p>
        <p>
          We use <strong>no analytics, no advertising, no tracking pixels and no third-party
          scripts</strong>. Fonts are served from this site, not from a font provider.
        </p>
      </DocumentSection>

      <DocumentSection id="retention" title="How long we keep it">
        <ul>
          <li>
            <strong>Demo data:</strong> every change a visitor makes is reset nightly, restoring the
            original sample data.
          </li>
          <li>
            <strong>Uploaded image files:</strong> the nightly reset deletes the record of an upload
            and then the file itself. A file uploaded in the hour before a reset is kept until the
            following night&apos;s reset, so no upload lasts more than about two days. Still, please
            do not upload anything personal.
          </li>
          <li>
            <strong>Sessions:</strong> a session lasts up to 30 days and is extended while it is in
            use. Expired sessions are deleted by a nightly job.
          </li>
          <li>
            <strong>Server logs:</strong> kept by the hosting provider under its own retention
            policy.
          </li>
        </ul>
      </DocumentSection>

      <DocumentSection id="sharing" title="Who else sees it">
        <p>
          We do not sell, rent or share personal information, and we do not use it for marketing.
          The only other parties that handle it are the infrastructure providers the site runs on —
          web hosting, a Postgres database, and file storage for uploaded photos — and only to
          provide that service to us.
        </p>
      </DocumentSection>

      <DocumentSection id="rights" title="Your choices">
        <p>
          You can use the public pages without signing in at all. You can delete the session
          cookie at any time from your browser, and signing out ends the session. If you want a
          record associated with your IP address removed before it expires, or have any question
          about this policy, email{' '}
          <a href={`mailto:${brand.supportEmail}`} className="text-ink underline underline-offset-4">
            {brand.supportEmail}
          </a>
          .
        </p>
        <p>
          The demo is not directed at children under 13 and we do not knowingly collect information
          from them.
        </p>
      </DocumentSection>

      <DocumentSection id="changes" title="Changes to this policy">
        <p>
          If what the site collects changes, this page changes with it and the date at the top is
          updated.
        </p>
      </DocumentSection>
    </PublicDocument>
  )
}
