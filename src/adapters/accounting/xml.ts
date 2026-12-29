import { SaxesParser } from 'saxes'

// JUST ENOUGH XML. A strict parser underneath, because the input arrives at a public address.

export type XmlNode = { name: string; attributes: Readonly<Record<string, string>>; children: XmlNode[]; text: string }

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Keeps the document plain ASCII, which QuickBooks reads the same whatever its code page is.
    .replace(/[^\x20-\x7e\n\t]/gu, (character) => `&#${character.codePointAt(0)};`)
}

const isXmlCharacter = (code: number) =>
  code === 9 || code === 10 || code === 13 || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff)

/** QuickBooks can pass on a control character somebody pasted into a name. One must not stop every check. */
function withoutIllegalCharacters(xml: string): string {
  return xml
    .replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (whole, hex?: string, decimal?: string) =>
      isXmlCharacter(hex ? parseInt(hex, 16) : Number(decimal)) ? whole : '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
}

const localName = (name: string) => name.slice(name.indexOf(':') + 1)

/** The document's root element, or null when it is not well formed. Prefixes are dropped. */
export function parseXml(xml: string): XmlNode | null {
  const parser = new SaxesParser()
  const top: XmlNode = { name: '', attributes: {}, children: [], text: '' }
  const open = [top]
  // No document type, so no custom entities, so nothing to expand.
  parser.on('doctype', () => { throw new Error('A document type is not allowed.') })
  parser.on('opentag', (tag) => {
    const node: XmlNode = { name: localName(tag.name), attributes: tag.attributes, children: [], text: '' }
    open.at(-1)?.children.push(node)
    open.push(node)
  })
  parser.on('text', (text) => { const node = open.at(-1); if (node) node.text += text })
  parser.on('cdata', (text) => { const node = open.at(-1); if (node) node.text += text })
  parser.on('closetag', () => { open.pop() })
  try {
    parser.write(withoutIllegalCharacters(xml)).close()
  } catch {
    return null
  }
  return top.children[0] ?? null
}

export const child = (node: XmlNode | undefined, name: string) => node?.children.find((item) => item.name === name)

/** The trimmed text of a child, or null when it is missing or blank. */
export const textOf = (node: XmlNode | undefined, name: string) => child(node, name)?.text.trim() || null
