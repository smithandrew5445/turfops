import { describe, expect, it } from 'vitest'

import { fillBlanks, greetingName, MESSAGE_KINDS, MESSAGES, SAMPLE_VALUES, unknownBlanks } from './messages'

describe('automatic messages', () => {
  it.each(MESSAGE_KINDS)('%s: our own wording only uses blanks we can fill', (kind) => {
    const { subject, body } = MESSAGES[kind]
    expect(unknownBlanks(kind, subject + body)).toEqual([])
    expect(fillBlanks(subject + body, SAMPLE_VALUES)).not.toMatch(/[[\]]/)
  })

  it('catches a blank it cannot fill, and one that belongs to another message', () => {
    expect(unknownBlanks('lead_reply', 'Hi [frist name], [First Name]')).toEqual(['frist name'])
    expect(unknownBlanks('lead_reply', 'You owe [amount]')).toEqual(['amount'])
  })

  it.each([
    ['Denise Okafor', 'Denise'],
    ["O'Neil", "O'Neil"],
    ['José', 'José'],
    ['http://spam.example buy now', 'there'],
    ['WIN$$$', 'there'],
    ['', 'there'],
    [null, 'there'],
  ])('greets %s as %s', (name, greeting) => {
    expect(greetingName(name)).toBe(greeting)
  })
})
