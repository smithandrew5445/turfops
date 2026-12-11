import type { Metadata } from 'next'
import Link from 'next/link'

import { DocumentSection, PublicDocument } from '@/components/public/public-document'
import { brand } from '@/config/brand'
import { LEGAL_LAST_UPDATED } from '@/config/site'
import { publicPageMetadata } from '../public-metadata'

// THE TERMS OF USE (TURF-074) — for the public demo only, the same scope as /privacy and for the
// same reason. The demo's real risks are specific and are named rather than buried in boilerplate:
// the logins are shared, visitor writes are visible to other visitors until the nightly reset, and
// nothing here is a service anyone is paying for. There is deliberately no pricing, subscription
// or account language — CLAUDE.md rules those out permanently, and implying them would be false.
//
// Governing law names Minnesota on the owner's instruction (2026-10-02). This page is a reasonable
// starting point and not legal advice.

export const metadata: Metadata = publicPageMetadata({
  title: `Terms of use — ${brand.name}`,
  description: `The rules for using the ${brand.name} public demo: shared logins, nightly resets, no warranty, and what not to upload.`,
  path: '/terms',
})

export default function TermsPage() {
  return (
    <PublicDocument
      title="Terms of use"
      lede="This site is a working demonstration of field-service software. Using it means agreeing to the few rules below — most of which exist because every visitor shares the same demo logins."
      lastUpdated={LEGAL_LAST_UPDATED}
    >
      <DocumentSection id="what-it-is" title="What this site is">
        <p>
          {brand.name} is a portfolio project and the software one lawncare, landscaping and
          snow-removal business runs on. This website is a public demonstration of it, filled with
          made-up sample data. It is not offered for sale, there are no paid plans, and using the
          demo creates no customer relationship.
        </p>
        <p>
          Every customer, business, address, phone number and note in the sample data is fictional.
          The towns do not exist, the phone numbers are in the range reserved for fiction, and the
          map pins are deliberately placed in the middle of Lake Superior. Any resemblance to a real
          person, business or property is coincidental.
        </p>
      </DocumentSection>

      <DocumentSection id="demo-rules" title="Using the demo">
        <ul>
          <li>
            The demo logins on the home page are <strong>shared by everyone</strong>. Anything you
            create, edit or upload can be seen and changed by other visitors.
          </li>
          <li>
            <strong>All demo changes are reset every night.</strong> Do not rely on the demo to
            store anything.
          </li>
          <li>
            <strong>Do not enter real personal information</strong>, and do not upload photos of
            real people, real homes, or anything you do not have the right to share.
          </li>
          <li>
            Do not upload anything unlawful, abusive or malicious, and do not use the demo to send
            messages to or about anyone.
          </li>
        </ul>
      </DocumentSection>

      <DocumentSection id="acceptable-use" title="Things not to do">
        <ul>
          <li>
            Do not try to break in: no probing for vulnerabilities beyond ordinary use, no attempts
            to reach data or accounts other than the published demo logins, and no attempts to get
            around rate limits.
          </li>
          <li>
            Do not overload the site with automated traffic. Normal clicking around, including
            quickly, is fine.
          </li>
        </ul>
        <p>
          If you find a security problem, please report it to{' '}
          <a href={`mailto:${brand.supportEmail}`} className="text-ink underline underline-offset-4">
            {brand.supportEmail}
          </a>{' '}
          instead of exploiting it. Good-faith reports are welcome.
        </p>
      </DocumentSection>

      <DocumentSection id="content" title="Your content and ours">
        <p>
          You keep whatever rights you have in anything you upload, and you give us permission to
          store and display it in the demo until it is reset or removed. We may remove anything at
          any time. The site’s design, text and code belong to their author.
        </p>
      </DocumentSection>

      <DocumentSection id="warranty" title="No warranty">
        <p>
          The demo is provided <strong>as is</strong>, free of charge, with no guarantee that it
          will be available, correct, or suitable for any purpose. Figures in the sample data —
          prices, hours, materials — are illustrative and are not advice about running a business.
          To the extent the law allows, we are not liable for any loss arising from using the site.
        </p>
      </DocumentSection>

      <DocumentSection id="privacy" title="Privacy">
        <p>
          What the site collects and why is described in the{' '}
          <Link href="/privacy" className="text-ink underline underline-offset-4">
            privacy policy
          </Link>
          .
        </p>
      </DocumentSection>

      <DocumentSection id="changes" title="Changes and governing law">
        <p>
          We may update these terms; the date at the top shows when they last changed. They are
          governed by the laws of the State of Minnesota, USA. Questions:{' '}
          <a href={`mailto:${brand.supportEmail}`} className="text-ink underline underline-offset-4">
            {brand.supportEmail}
          </a>
          .
        </p>
      </DocumentSection>
    </PublicDocument>
  )
}
