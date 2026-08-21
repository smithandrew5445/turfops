import type { Metadata } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { brand } from '@/config/brand'
import './globals.css'

const geistSans = Geist({ variable: '--font-geist-sans', subsets: ['latin'] })
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'] })

// ADR-0004: title comes from config so a rename is one edit, not a find-and-replace.
export const metadata: Metadata = {
  title: brand.name,
  description: `${brand.name} — field-service management for lawncare, landscaping, and snow removal.`,
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>{children}</body>
    </html>
  )
}
