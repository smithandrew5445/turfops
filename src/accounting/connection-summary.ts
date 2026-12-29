import { businessLocalDate, formatDate, formatTime } from '@/lib/datetime'

export type ConnectionSummary = { isConnected: boolean; isTrouble: boolean; label: string }

/** A weekend with the office PC off is normal. Longer is worth saying in red. */
const QUIET_MS = 3 * 86_400_000

type Facts = { passwordHash: string | null; connectedAt: Date | null; lastCheckedAt: Date | null; lastProblem: string | null }

/** How the link to QuickBooks is doing, in one sentence. */
export function connectionSummary(connection: Facts | null, now = new Date()): ConnectionSummary {
  if (!connection?.passwordHash) return { isConnected: false, isTrouble: false, label: 'QuickBooks isn’t connected.' }
  const { lastCheckedAt, lastProblem } = connection
  if (lastProblem !== null) return { isConnected: true, isTrouble: true, label: lastProblem }
  if (lastCheckedAt === null) return { isConnected: true, isTrouble: false, label: 'Waiting to hear from QuickBooks for the first time.' }
  const isToday = businessLocalDate(lastCheckedAt) === businessLocalDate(now)
  const when = isToday ? `today at ${formatTime(lastCheckedAt)}` : `on ${formatDate(lastCheckedAt)} at ${formatTime(lastCheckedAt)}`
  const isQuiet = now.getTime() - lastCheckedAt.getTime() > QUIET_MS
  return {
    isConnected: true,
    isTrouble: isQuiet,
    label: isQuiet
      ? `We last heard from QuickBooks ${when}, so reminders are waiting. Open QuickBooks and the Web Connector on your office computer.`
      : `Last checked QuickBooks ${when}.`,
  }
}
