import type { Metadata } from 'next'
import { Archivo, IBM_Plex_Mono, Public_Sans } from 'next/font/google'
import { brand } from '@/config/brand'
import { siteOrigin } from '@/config/site'
import './globals.css'

// THE TYPEFACE PAIRING. Three faces, three jobs, self-hosted by next/font so there is no
// Google request at runtime and no layout shift (portability budget: no third-party
// dependency in the render path).
//
// Archivo — display and UI chrome. A squared grotesque descended from grotesque signage:
// tight, slightly condensed, industrial without being a novelty face. It gives headings and
// badges the look of something stencilled on equipment rather than set in a UI kit.
const archivo = Archivo({
  variable: '--font-archivo',
  subsets: ['latin'],
  // Variable, for the width axis behind `.lettering` (globals.css). Weights come with it.
  axes: ['wdth'],
  display: 'swap',
})

// Public Sans — body copy. The USWDS text face: tall x-height, open apertures, generous
// spacing, drawn specifically to stay legible at small sizes on poor screens. That brief is
// nearly "a phone in direct sunlight", which is why it carries the field screens too.
const publicSans = Public_Sans({
  variable: '--font-public-sans',
  subsets: ['latin'],
  display: 'swap',
})

// IBM Plex Mono — data only. Tabular figures so times, accumulation, sq ft, durations and
// money align in columns; the office record is a dense grid of numbers, and proportional
// figures make a column of them impossible to scan.
const plexMono = IBM_Plex_Mono({
  variable: '--font-plex-mono',
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  display: 'swap',
})

// ADR-0004: title comes from config so a rename is one edit, not a find-and-replace.
//
// `metadataBase` lets canonical links and link-preview URLs be written as paths; without it Next
// resolves them against localhost and warns. The origin comes from AUTH_URL (src/config/site.ts).
export const metadata: Metadata = {
  metadataBase: siteOrigin(),
  title: brand.name,
  description: `${brand.name} — field-service management for lawncare, landscaping, and snow removal.`,
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The scheme class lives on the route-group layout, not here: `.scheme-office` and
    // `.scheme-field` (src/app/globals.css) are mutually exclusive, so office chrome can
    // never inherit field contrast and the crew screen is never one cascade away from a
    // white background at 4am. Only the font variables are global.
    <html lang="en">
      <body className={`${publicSans.variable} ${archivo.variable} ${plexMono.variable}`}>
        {children}
      </body>
    </html>
  )
}
