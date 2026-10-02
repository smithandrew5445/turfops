import { ImageResponse } from 'next/og'

import { brand } from '@/config/brand'
import { PREVIEW_IMAGE } from './(public)/public-metadata'

// THE LINK-PREVIEW IMAGE (TURF-074) — what LinkedIn, Slack and iMessage show when the demo URL is
// pasted, which for a portfolio piece is often the first impression, before anyone clicks.
//
// GENERATED, NOT A STATIC PNG, for ADR-0004: the product name is a placeholder that will change,
// and a PNG with it baked in is a second copy of the name that no find-and-replace would reach.
// Rendered at BUILD time (no request-time API here, so Next prerenders it) — no per-request cost
// and no runtime dependency on anything but Node, so it survives the phase-2 move unchanged.
//
// AT THE APP ROOT, NOT IN (public), and the reason is measured rather than tidy. Inside a route
// group Next serves it at a HASHED path (`/opengraph-image-1c1a04` in the build output), which the
// proxy's exact-match public list cannot name — so a link-preview bot, which has no cookie, would
// get a 307 to /sign-in and every shared link would preview as a broken image. At the root the path
// is the stable `/opengraph-image`. Office and crew pages inherit the tag too, which costs nothing:
// they are noindex and behind sign-in, so nothing ever previews them.
//
// Colours are the field scheme's literal values (src/app/globals.css: --turf-950, --hivis-500,
// --ink, --ink-muted). CSS variables do not exist inside the image renderer, so they are repeated
// here; the preview matches the landing page a visitor lands on after clicking it.
// Read from the metadata helper, which names this image explicitly on every public page (see its
// header for why the file convention alone did not put an og:image on them).
export const alt = PREVIEW_IMAGE.alt
export const size = { width: PREVIEW_IMAGE.width, height: PREVIEW_IMAGE.height }
export const contentType = 'image/png'

const CANVAS = '#060f0a'
const INK = '#f4f8f3'
const INK_MUTED = '#b6c6ba'
const HIVIS = '#c3dd0a'

export default function OpengraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 80,
        background: CANVAS,
        color: INK,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
        {/* The one hi-vis slab, as on the landing page — palette's one-accent rule. */}
        <div style={{ width: 24, height: 72, background: HIVIS }} />
        <div style={{ fontSize: 72, fontWeight: 700, letterSpacing: -2 }}>{brand.name}</div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div style={{ fontSize: 56, fontWeight: 700, lineHeight: 1.1, letterSpacing: -1 }}>
          One durable record per property.
        </div>
        <div style={{ fontSize: 32, color: INK_MUTED }}>
          Field-service software for lawncare, landscaping and snow removal. Live demo inside.
        </div>
      </div>
    </div>,
    size,
  )
}
