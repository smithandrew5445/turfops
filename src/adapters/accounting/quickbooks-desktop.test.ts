import { describe, expect, it } from 'vitest'

import { type CheckState, connectionFile, newCheck, nextQuestion, readAnswer, readCall, writeAnswer } from './quickbooks-desktop'
import { escapeXml, parseXml, textOf } from './xml'

// THE TWO LANGUAGES QUICKBOOKS SPEAKS (TURF-092), checked against the shapes in Intuit's own reference.

const answer = (kind: 'Invoice' | 'Customer', rows: string, attributes = 'statusCode="0"') =>
  `<?xml version="1.0" ?><QBXML><QBXMLMsgsRs><${kind}QueryRs requestID="1" ${attributes}>${rows}</${kind}QueryRs></QBXMLMsgsRs></QBXML>`

const invoice = (id: string, extra = '', customer = 'C1', balance = '240.00') =>
  `<InvoiceRet><TxnID>${id}</TxnID><CustomerRef><ListID>${customer}</ListID><FullName>Tran, Vic</FullName></CustomerRef>` +
  `<TxnDate>2026-12-01</TxnDate><RefNumber>10${id}</RefNumber><BalanceRemaining>${balance}</BalanceRemaining>${extra}</InvoiceRet>`

const customer = (id: string, extra = '') => `<CustomerRet><ListID>${id}</ListID><Name>Tran, Vic</Name>${extra}</CustomerRet>`

function read(state: CheckState, xml: string, known: string[] = []): CheckState {
  const next = readAnswer(state, xml, known)
  if (!next.ok) throw new Error(next.error.message)
  return next.data
}

const asking = (state: CheckState) => nextQuestion(state) ?? ''
const settling = (...ids: string[]) => ({ ...newCheck(), step: 'settled' as const, settledQueue: ids })

describe('xml', () => {
  it('escapes markup and anything outside plain ASCII', () => {
    expect(escapeXml('<Señor & "Co">')).toBe('&lt;Se&#241;or &amp; &quot;Co&quot;&gt;')
  })

  it('refuses a document type, so there are no entities to expand', () => {
    expect(parseXml('<!DOCTYPE a [<!ENTITY b "bbbb">]><a>&b;</a>')).toBeNull()
    expect(parseXml('<!DOCTYPE a SYSTEM "file:///etc/passwd"><a/>')).toBeNull()
  })

  it('refuses what is not well formed, and survives a stray control character', () => {
    expect(parseXml('<a><b></a>')).toBeNull()
    expect(parseXml('')).toBeNull()
    expect(textOf(parseXml('<a><b>Vic&#x13; Tran</b></a>') ?? undefined, 'b')).toBe('Vic Tran')
  })
})

describe('the Web Connector calls', () => {
  it('reads a call, whatever prefix it uses, and unwraps the escaped answer inside it', () => {
    const call = readCall(
      '<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' +
        '<receiveResponseXML xmlns="http://developer.intuit.com/"><ticket>t</ticket><response>&lt;QBXML/&gt;</response></receiveResponseXML></s:Body></s:Envelope>',
    )
    expect(call?.method).toBe('receiveResponseXML')
    expect(call?.argument('response')).toBe('<QBXML/>')
    expect(call?.argument('hresult')).toBe('')
    expect(readCall('hello')).toBeNull()
    expect(readCall('<html><Body><x/></Body></html>')).toBeNull()
  })

  it('answers in the shape the service describes', () => {
    expect(writeAnswer('authenticate', ['ticket', 'nvu'])).toContain(
      '<authenticateResponse xmlns="http://developer.intuit.com/"><authenticateResult><string>ticket</string><string>nvu</string></authenticateResult></authenticateResponse>',
    )
    expect(writeAnswer('sendRequestXML', '<QBXML>')).toContain('<sendRequestXMLResult>&lt;QBXML&gt;</sendRequestXMLResult>')
    expect(writeAnswer('receiveResponseXML', 100)).toContain('>100<')
  })

  it('writes a connection file with no password in it', () => {
    const file = connectionFile({ appName: 'A & B', url: 'https://app.example/api/quickbooks', fileId: 'f' })
    const root = parseXml(file)
    expect(root?.name).toBe('QBWCXML')
    expect(textOf(root ?? undefined, 'AppName')).toBe('A & B')
    expect(textOf(root ?? undefined, 'FileID')).toBe('{f}')
    expect(textOf(root ?? undefined, 'AppDescription')?.length).toBeLessThanOrEqual(80)
    expect(file).not.toMatch(/password/i)
  })
})

describe('one check of the books', () => {
  it('only ever asks questions', () => {
    const states: CheckState[] = [
      newCheck(), { ...newCheck(), step: 'customers', customerQueue: ['C1'] }, settling('1'),
    ]
    for (const state of states) {
      expect(parseXml(asking(state)), 'well formed').not.toBeNull()
      expect(asking(state)).not.toMatch(/(Add|Mod|Del|Void)Rq/)
      expect(asking(state)).toMatch(/<(Invoice|Customer)QueryRq /)
    }
  })

  it('reads every page, then the customers, then finishes', () => {
    let state = newCheck()
    expect(asking(state)).toContain('iterator="Start"')
    state = read(state, answer('Invoice', invoice('1'), 'statusCode="0" iteratorRemainingCount="1" iteratorID="{I}"'))
    expect(asking(state)).toContain('iterator="Continue" iteratorID="{I}"')
    state = read(state, answer('Invoice', invoice('2'), 'statusCode="0" iteratorRemainingCount="0" iteratorID="{I}"'))
    expect(asking(state)).toContain('<ListID>C1</ListID>')
    state = read(state, answer('Customer', customer('C1', '<FirstName>Vic</FirstName><LastName>Tran</LastName><Email>v@example.com</Email>')))
    expect(state.step).toBe('done')
    expect(nextQuestion(state)).toBeNull()
    expect(state.owed.map((row) => row.id)).toEqual(['1', '2'])
    expect(state.customers[0]).toMatchObject({ contactName: 'Vic Tran', email: 'v@example.com', parentId: null })
  })

  it('finishes at once when nobody owes anything', () => {
    expect(read(newCheck(), answer('Invoice', '', 'statusCode="1" statusSeverity="Info"')).step).toBe('done')
  })

  it('leaves out invoices that are not final or not owed', () => {
    const state = read(newCheck(), answer('Invoice', invoice('1', '<IsPending>true</IsPending>') + invoice('2', '', 'C1', '0.00') + invoice('3')))
    expect(state.owed.map((row) => row.id)).toEqual(['3'])
  })

  it('climbs from a job to the customer who pays', () => {
    let state = read(newCheck(), answer('Invoice', invoice('1', '', 'JOB')))
    state = read(state, answer('Customer', customer('JOB', '<ParentRef><ListID>TOP</ListID></ParentRef>')))
    expect(asking(state)).toContain('<ListID>TOP</ListID>')
    expect(read(state, answer('Customer', customer('TOP'))).step).toBe('done')
  })

  it('asks about invoices that dropped off the list instead of assuming they were paid', () => {
    const state = read(newCheck(), answer('Invoice', '', 'statusCode="1"'), ['9'])
    expect(state.step).toBe('settled')
    expect(asking(state)).toContain('<TxnID>9</TxnID><IncludeLinkedTxns>true</IncludeLinkedTxns>')
  })

  it('tells paid, credited, voided and still owed apart', () => {
    const payment = (date: string) => `<LinkedTxn><TxnID>p</TxnID><TxnType>ReceivePayment</TxnType><TxnDate>${date}</TxnDate><Amount>-1</Amount></LinkedTxn>`
    const state = read(settling('1', '2', '3', '4'), answer('Invoice',
      invoice('1', `<AppliedAmount>-240.00</AppliedAmount>${payment('2026-12-20')}${payment('2026-12-05')}`, 'C1', '0.00') +
      invoice('2', '<AppliedAmount>-240.00</AppliedAmount>', 'C1', '0.00') +
      invoice('3', '<AppliedAmount>0.00</AppliedAmount>', 'C1', '0.00') +
      invoice('4')))
    expect(state.settled).toEqual([
      { id: '1', outcome: 'paid', paidOn: '2026-12-20', isPayment: true },
      { id: '2', outcome: 'paid', paidOn: null, isPayment: false },
      { id: '3', outcome: 'gone' },
    ])
    expect(state.step).toBe('done')
  })

  it('calls an invoice deleted only after asking for it by itself', () => {
    let state = read(settling('1', '2'), answer('Invoice', '', 'statusCode="500" statusSeverity="Warn"'))
    expect(state.settled).toEqual([])
    expect(asking(state)).not.toContain('<TxnID>2</TxnID>')
    state = read(state, answer('Invoice', invoice('1')))
    state = read(state, answer('Invoice', '', 'statusCode="500" statusSeverity="Warn"'))
    expect(state.settled).toEqual([{ id: '2', outcome: 'gone' }])
    expect(state.step).toBe('done')
  })

  it.each([
    ['garbage', 'nope'],
    ['the wrong kind of answer', answer('Customer', '')],
    ['an amount that is not one', answer('Invoice', invoice('1', '', 'C1', 'lots'))],
    ['an empty page that promises more', answer('Invoice', '', 'statusCode="0" iteratorRemainingCount="5" iteratorID="{I}"')],
  ])('stops on %s', (_, xml) => {
    expect(readAnswer(newCheck(), xml, ['9']).ok).toBe(false)
  })

  it('passes on what QuickBooks said when it refuses', () => {
    const next = readAnswer(newCheck(), answer('Invoice', '', 'statusCode="3260" statusSeverity="Error" statusMessage="Insufficient permission."'), [])
    expect(next.ok ? '' : next.error.message).toBe('QuickBooks said: Insufficient permission.')
  })
})
