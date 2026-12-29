import { db } from '@/db/client'
import { pruneExpiredRateLimits } from '@/db/maintenance/prune-rate-limits'
import { pruneExpiredSessions } from '@/db/maintenance/prune-sessions'
import { businessLocalDate } from '@/lib/datetime'
import { hasCronSecret } from '@/lib/http/cron-secret'
import { queueDailyMessages } from '@/messaging/daily'
import { getSettings, senderFor, sendQueued } from '@/messaging/outbox'

// THE MORNING RUN: write today's reminders, then send whatever is waiting. Any scheduler can call it
// (portability budget rule 3), and calling it twice sends nothing twice.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function handle(request: Request): Promise<Response> {
  // 404 like the other operator routes: a stranger learns nothing about what is here.
  if (!hasCronSecret(request)) return Response.json({ error: 'Not found.' }, { status: 404 })

  const queued = await db.transaction((tx) => queueDailyMessages(tx, businessLocalDate()))
  const sending = await sendQueued(db, senderFor(await getSettings(db)))
  // Housekeeping the demo gets from its nightly reset, which a business's own copy never runs.
  await pruneExpiredSessions(db)
  await pruneExpiredRateLimits(db)
  // Counts only. This lands in scheduler logs, which are no place for customers' addresses.
  return Response.json({ queued, sending }, { status: sending.failed > 0 ? 500 : 200 })
}

// Vercel's scheduler calls with GET, and curl in a crontab usually does too.
export const GET = handle
export const POST = handle
