import { describe, expect, it } from 'vitest'

import { firstEmail, payersByAccount, personName } from './apply-snapshot'
import { connectionSummary } from './connection-summary'

const NOW = new Date('2026-12-29T21:15:00Z')
const facts = { passwordHash: 'x', connectedAt: NOW, lastCheckedAt: NOW, lastProblem: null }

describe('connectionSummary', () => {
  it('says how it is going in one sentence', () => {
    expect(connectionSummary(null, NOW).isConnected).toBe(false)
    expect(connectionSummary({ ...facts, passwordHash: null }, NOW).isConnected).toBe(false)
    expect(connectionSummary({ ...facts, lastCheckedAt: null }, NOW).label).toContain('first time')
    expect(connectionSummary(facts, NOW)).toEqual({ isConnected: true, isTrouble: false, label: 'Last checked QuickBooks today at 3:15pm.' })
    expect(connectionSummary({ ...facts, lastProblem: 'Oh no.' }, NOW)).toMatchObject({ isTrouble: true, label: 'Oh no.' })
  })

  it('allows a quiet weekend, then says so', () => {
    const daysAgo = (days: number) => ({ ...facts, lastCheckedAt: new Date(NOW.getTime() - days * 86_400_000) })
    expect(connectionSummary(daysAgo(2.5), NOW).isTrouble).toBe(false)
    expect(connectionSummary(daysAgo(3.5), NOW).isTrouble).toBe(true)
  })
})

describe('reading people out of QuickBooks', () => {
  it('finds one usable address', () => {
    expect(firstEmail('Vic@Example.com; other@example.com')).toBe('vic@example.com')
    expect(firstEmail('call him')).toBeNull()
    expect(firstEmail(null)).toBeNull()
  })

  it('turns a sorting name round, and leaves a company alone', () => {
    expect(personName('Tran, Vic')).toBe('Vic Tran')
    expect(personName('Ridgeline HOA')).toBeNull()
    expect(personName('Smith, Jones, LLC')).toBeNull()
  })

  it('bills two jobs to the one customer above them, filling gaps from the job', () => {
    const invoice = (id: string, customerId: string) => ({ id, customerId, customerName: 'x', number: null, sentOn: '2026-12-01', dueOn: null, balance: '1.00' })
    const account = (id: string, parentId: string | null, email: string | null) => ({ id, parentId, name: id, companyName: null, contactName: null, phone: null, email })
    const payers = payersByAccount({
      owed: [invoice('1', 'front'), invoice('2', 'back'), invoice('3', 'unknown')],
      customers: [account('front', 'top', 'front@example.com'), account('back', 'top', null), account('top', null, null)],
    })
    expect(payers.get('front')).toBe(payers.get('back'))
    expect(payers.get('back')).toMatchObject({ id: 'top', email: 'front@example.com' })
    expect(payers.get('unknown')).toMatchObject({ id: 'unknown', name: 'x' })
  })
})
