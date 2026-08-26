import type { InferInsertModel } from 'drizzle-orm'

import { infoArticles, infoCategories } from '@/db/schema/info'

import { USER_OFFICE } from './accounts'
import { seedId } from './ids'

// Slice 3 seed — the shop binder.
//
// THREE ARTICLES, ONE PER SHAPE, and the choice is deliberate for the reason the 71st visit exists
// (docs/roadmap.md § Slice 2): a feature that is green in CI and unreachable by a human clicking
// through is indistinguishable from unbuilt. So the seed covers a numbered checklist, a short
// prose-and-list article, and a DRAFT — so the office list has a draft badge to render and the field
// list demonstrably does not show it.
//
// The content is written the way a foreman writes, not the way documentation is written. An article
// that reads like a software manual is one nobody in a truck finishes.

const CATEGORY_END_OF_DAY = seedId('info_category', 'end-of-day')
const CATEGORY_SAFETY = seedId('info_category', 'safety')
const CATEGORY_EQUIPMENT = seedId('info_category', 'equipment')

export const infoCategoryRows: InferInsertModel<typeof infoCategories>[] = [
  // Sort order is the owner's, not alphabetical: end-of-day is what gets opened most, so it is first.
  { id: CATEGORY_END_OF_DAY, name: 'End of day', slug: 'end-of-day', sortOrder: 10 },
  { id: CATEGORY_SAFETY, name: 'Safety', slug: 'safety', sortOrder: 20 },
  { id: CATEGORY_EQUIPMENT, name: 'Equipment', slug: 'equipment', sortOrder: 30 },
]

/** Published articles carry `publishedAt` — the check constraint requires the pair to agree. */
const PUBLISHED_AT = new Date('2026-04-02T13:00:00Z')

export const infoArticleRows: InferInsertModel<typeof infoArticles>[] = [
  {
    id: seedId('info_article', 'end-of-day-shop-lockdown'),
    categoryId: CATEGORY_END_OF_DAY,
    slug: 'end-of-day-shop-lockdown',
    title: 'End of day shop lockdown',
    summary: 'Last crew out runs this list. Takes four minutes.',
    // A NUMBERED PROCEDURE, which is the shape that justified structured markup over plain text: the
    // failure mode of a wall of prose is a step being skipped because it visually merged with the one
    // above it, and here the skipped step is a fuel cap or an unlocked gate.
    body: [
      '## Before anyone leaves',
      '',
      '1. Walk the trailers. Every gate pinned, every ramp up and latched.',
      '2. Fuel cans capped and back in the flammables cabinet — not on the trailer overnight.',
      '3. Mowers off the trailers if they are getting serviced tomorrow, on if they are not.',
      '4. Blowers and trimmers inside. They walk off the fastest.',
      '5. Batteries on the chargers. All of them, even the ones at half.',
      '',
      '## The building',
      '',
      '1. Compressor drained. The tank valve at the bottom, quarter turn, let it hiss out.',
      '2. Shop lights off, bay heater down to 50.',
      '3. Roll door down and pinned. The side door locks itself, the roll door does not.',
      '4. Gate closed and padlocked.',
      '',
      '**If you are the last one out and something on this list is not done, do it or text the office.**',
      'Nobody is in trouble for a mower left out. Somebody is in trouble for it going missing quietly.',
    ].join('\n'),
    audience: 'all',
    status: 'published',
    publishedAt: PUBLISHED_AT,
    sortOrder: 10,
    // Pinned: this is the one that gets opened in a yard with no signal, at the end of a long day.
    isOfflinePinned: true,
    authorUserId: USER_OFFICE,
  },
  {
    id: seedId('info_article', 'stretch-before-you-start'),
    categoryId: CATEGORY_SAFETY,
    slug: 'stretch-before-you-start',
    title: 'Stretch before you start',
    summary: 'Five minutes at the first stop. Backs and shoulders, mostly.',
    body: [
      'Do these at the first stop, not at the shop — you want them after the drive, not before it.',
      '',
      '- **Hamstrings.** Foot up on the trailer fender, leg straight, lean forward until it pulls. Thirty seconds each side.',
      '- **Lower back.** Hands on hips, lean back slowly, hold. Do not bounce.',
      '- **Shoulders and neck.** Arm across the chest, hold with the other arm. Then ear to shoulder, both sides.',
      '- **Wrists and forearms.** The trimmer and the blower do this to you. Palm out, fingers back, gentle pull.',
      '',
      'The two injuries that actually put people out in this trade are backs from lifting wrong and',
      'shoulders from a day of trimmer vibration. Neither one announces itself — they show up on a',
      'Thursday after four good days.',
    ].join('\n'),
    audience: 'crew',
    status: 'published',
    publishedAt: PUBLISHED_AT,
    sortOrder: 10,
    isOfflinePinned: true,
    authorUserId: USER_OFFICE,
  },
  {
    // A DRAFT, and it is here to be visible in the office list and INVISIBLE in the field list. Without
    // one, the audience/status filter is a WHERE clause nothing on screen demonstrates.
    id: seedId('info_article', 'stringing-the-weed-eater'),
    categoryId: CATEGORY_EQUIPMENT,
    slug: 'stringing-the-weed-eater',
    title: 'Stringing the weed eater',
    summary: null,
    body: [
      'Half written — the photos are on my phone still.',
      '',
      '- 0.095 line for the Stihls, not the 0.080. The thin stuff is for the little homeowner units.',
      '',
      '[image:1]',
      '',
      '- Wind it the direction of the arrow on the spool. Backwards and it will not feed.',
      '',
      '[image:2]',
      '',
      '- About twenty feet. If you cannot close the cap it is too much.',
    ].join('\n'),
    audience: 'all',
    // Draft, so `publishedAt` MUST be null — `info_articles_published_at_matches_status` enforces the
    // pair in both directions.
    status: 'draft',
    sortOrder: 10,
    isOfflinePinned: false,
    authorUserId: USER_OFFICE,
  },
]
