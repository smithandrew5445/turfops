import { LockKeyhole } from 'lucide-react'
import Link from 'next/link'
import type { Metadata } from 'next'

import { requirePermission } from '@/auth/guard'
import { InfoCategoryManager } from '@/components/office/info-category-manager'
import { EmptyState } from '@/components/ui/empty-state'
import { LinkButton } from '@/components/ui/button'
import { brand } from '@/config/brand'
import { getAllInfoCategories } from '@/db/queries/info'

// CATEGORY MANAGEMENT — the sections of the binder.
//
// Small on purpose: a name and a display order. There is no nesting, no icons and no descriptions,
// because six categories over forty documents does not need any of it and every one of them is a field
// the owner has to fill in before they can write the thing they actually came to write.
//
// RETIRE, NEVER DELETE. The FK from articles is `restrict`, so a category with articles in it cannot be
// deleted at all — and retiring is the honest operation anyway: the articles still exist, they just stop
// having a visible section. The count is shown next to each one so that decision is informed.

export const metadata: Metadata = {
  title: `Info categories — ${brand.name}`,
}

export default async function InfoCategoriesPage() {
  const auth = await requirePermission('info:write')

  if (!auth.ok) {
    return (
      <div className="py-12">
        <EmptyState
          icon={<LockKeyhole aria-hidden="true" className="size-8" />}
          title="Not available for your role"
          description={auth.error.message}
          action={
            <LinkButton href="/sign-in" variant="primary" size="lg">
              Sign in
            </LinkButton>
          }
        />
      </div>
    )
  }

  const categories = await getAllInfoCategories({ role: auth.data.role })

  return (
    <>
      <Link
        href="/info"
        className="text-sm text-ink-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
      >
        <span aria-hidden="true">← </span>
        Info
      </Link>
      <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-ink">Categories</h1>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        The sections of the binder. Lower numbers show first. A category cannot be deleted once it has
        articles in it — retire it instead, and the articles stay put.
      </p>

      <InfoCategoryManager categories={categories} />
    </>
  )
}
