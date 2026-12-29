import { createHash, timingSafeEqual } from 'node:crypto'

const digest = (value: string) => createHash('sha256').update(value).digest()

/** Fails closed: an unset or placeholder secret means nobody may call the job, not everybody. */
export function hasCronSecret(request: Request): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected || expected === 'replace-me-with-a-generated-secret') return false
  const header = request.headers.get('authorization') ?? ''
  return timingSafeEqual(digest(header), digest(`Bearer ${expected}`))
}
