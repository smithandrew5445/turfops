import 'server-only'

import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'

import { type ConnectorCall, CONNECTOR_USER, newCheck, nextQuestion, PROGRESS, readAnswer } from '@/adapters/accounting/quickbooks-desktop'
import { quickbooksConnection } from '@/db/schema/accounting'
import { invoices } from '@/db/schema/invoices'
import type { Database, Writer } from '@/messaging/outbox'

import { applySnapshot } from './apply-snapshot'

// THE CONVERSATION WITH THE WEB CONNECTOR (TURF-092): who is calling, which check they are on, what to say.

const SESSION_HOURS = 2

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const isMatch = (value: string, stored: string | null) =>
  stored !== null && timingSafeEqual(Buffer.from(hash(value)), Buffer.from(stored))

export type QuickbooksConnection = typeof quickbooksConnection.$inferSelect

export async function getConnection(reader: Pick<Writer, 'select'>): Promise<QuickbooksConnection | null> {
  const [row] = await reader.select().from(quickbooksConnection).where(eq(quickbooksConnection.id, 1))
  return row ?? null
}

/**
 * Twenty letters and digits with no look-alikes, in groups so it can be typed from a phone. It is random
 * and about 99 bits long, so a plain hash is enough: there is nothing to guess.
 */
export async function createConnectorPassword(database: Pick<Writer, 'insert'>): Promise<string> {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789'
  const password = Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => letters[randomInt(letters.length)]).join('')).join('-')
  const next = {
    passwordHash: hash(password), connectedAt: new Date(), lastProblem: null, sessionTicketHash: null, sessionState: null,
  }
  await database.insert(quickbooksConnection).values({ id: 1, ...next }).onConflictDoUpdate({ target: quickbooksConnection.id, set: next })
  return password
}

/** Forgets the password and the company file. The invoices stay, and are his to mark paid from then on. */
export async function disconnect(database: Pick<Writer, 'update'>): Promise<void> {
  await database.update(quickbooksConnection).set({
    passwordHash: null, connectedAt: null, companyFile: null, lastCheckedAt: null, lastProblem: null,
    sessionTicketHash: null, sessionStartedAt: null, sessionCompanyFile: null, sessionState: null,
  })
}

export type Reply = { answer: string | number | readonly string[]; didFinish: boolean }

const say = (answer: Reply['answer']): Reply => ({ answer, didFinish: false })

/** Null for a method that is not part of the Web Connector's service. */
export async function answerConnector(database: Database, call: ConnectorCall): Promise<Reply | null> {
  const ticket = call.argument('ticket')
  switch (call.method) {
    case 'serverVersion':
      return say('1.0')
    case 'clientVersion':
      return say('')
    case 'authenticate':
      return say(await authenticate(database, call.argument('strUserName'), call.argument('strPassword')))
    case 'sendRequestXML':
      return say(await ask(database, ticket, call.argument('strCompanyFileName').trim()))
    case 'receiveResponseXML':
      return receive(database, ticket, call)
    case 'connectionError':
      if (await inSession(database, ticket)) {
        await recordProblem(database, `The Web Connector couldn’t open QuickBooks. ${plain(call.argument('message'))}`)
      }
      return say('done')
    case 'getLastError': {
      const session = await inSession(database, ticket)
      return say(session?.lastProblem ?? 'This check stopped. Start it again.')
    }
    case 'closeConnection':
      return say('Finished.')
    default:
      return null
  }
}

const plain = (message: string) => message.replace(/\s+/g, ' ').trim().slice(0, 300)

async function authenticate(database: Database, user: string, password: string): Promise<string[]> {
  const connection = await getConnection(database)
  // `nvu` is the Web Connector's word for "not a valid user".
  if (user !== CONNECTOR_USER || !isMatch(password.trim(), connection?.passwordHash ?? null)) return ['', 'nvu']
  const ticket = randomUUID()
  await database.update(quickbooksConnection).set({
    sessionTicketHash: hash(ticket), sessionStartedAt: new Date(), sessionCompanyFile: null, sessionState: newCheck(),
  })
  // Blank means "whichever company file is open". `ask` makes sure it is the right one.
  return [ticket, '']
}

async function inSession(database: Pick<Writer, 'select'>, ticket: string, lock = false): Promise<QuickbooksConnection | null> {
  const query = database.select().from(quickbooksConnection).where(and(
    eq(quickbooksConnection.id, 1),
    isNotNull(quickbooksConnection.passwordHash),
    sql`${quickbooksConnection.sessionStartedAt} > now() - ${SESSION_HOURS} * interval '1 hour'`,
  ))
  const [row] = await (lock ? query.for('update') : query)
  return row && isMatch(ticket, row.sessionTicketHash) ? row : null
}

async function recordProblem(database: Pick<Writer, 'update'>, problem: string): Promise<void> {
  await database.update(quickbooksConnection).set({ lastProblem: problem, sessionState: null })
}

/** The next question. Blank makes the Web Connector ask what went wrong. */
async function ask(database: Database, ticket: string, companyFile: string): Promise<string> {
  const session = await inSession(database, ticket)
  if (session === null || session.sessionState === null) return ''
  const isOther = (known: string | null) => known !== null && companyFile !== '' && known.toLowerCase() !== companyFile.toLowerCase()
  if (isOther(session.companyFile) || isOther(session.sessionCompanyFile)) {
    // In another company's books, every invoice we know would look deleted.
    await recordProblem(
      database,
      `QuickBooks had a different company file open (${plain(companyFile)}), so nothing was changed. Open your usual one. If you moved it, disconnect and connect again.`,
    )
    return ''
  }
  if (session.sessionCompanyFile === null && companyFile !== '') {
    await database.update(quickbooksConnection).set({ sessionCompanyFile: companyFile })
  }
  return nextQuestion(session.sessionState) ?? ''
}

/** A negative answer makes the Web Connector stop and ask what went wrong. */
const STOPPED = say(-1)

async function receive(database: Database, ticket: string, call: ConnectorCall): Promise<Reply> {
  if (call.argument('hresult').trim() !== '') {
    if (await inSession(database, ticket)) {
      await recordProblem(database, `QuickBooks couldn’t answer. ${plain(call.argument('message'))}`)
    }
    return STOPPED
  }
  try {
    return await database.transaction(async (tx) => {
      const session = await inSession(tx, ticket, true)
      if (session === null || session.sessionState === null) return STOPPED
      const known = await tx
        .select({ id: invoices.quickbooksId })
        .from(invoices)
        .where(and(isNotNull(invoices.quickbooksId), isNull(invoices.paidOn)))
      const next = readAnswer(session.sessionState, call.argument('response'), known.flatMap(({ id }) => id ?? []))
      if (!next.ok) {
        await recordProblem(tx, next.error.message)
        return STOPPED
      }
      if (next.data.step !== 'done') {
        await tx.update(quickbooksConnection).set({ sessionState: next.data })
        return say(PROGRESS[next.data.step])
      }
      await applySnapshot(tx, next.data)
      await tx.update(quickbooksConnection).set({
        companyFile: session.companyFile ?? session.sessionCompanyFile, lastCheckedAt: new Date(), lastProblem: null, sessionState: null,
      })
      return { answer: PROGRESS.done, didFinish: true }
    })
  } catch (error) {
    // Rolled back, so the list is as it was. The name only: a database error can quote a customer's row.
    console.error('[quickbooks] a finished check could not be saved:', error instanceof Error ? error.name : 'unknown')
    await recordProblem(database, 'We read QuickBooks but couldn’t save what it said. Nothing was changed. It will try again by itself.')
    return STOPPED
  }
}
