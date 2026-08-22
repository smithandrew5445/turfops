// Unit tests for the article body parser.
//
// TWO GROUPS MATTER MOST HERE, and neither is the happy path.
//
// 1. THE PARSE IS TOTAL. Every malformed, hostile or unsupported input must produce blocks rather
//    than throwing or dropping content. That property is what lets an owner type into a phone
//    without being blocked by syntax, and it is the reason this parser exists instead of a library.
// 2. NOTHING BECOMES MARKUP. The renderer maps this AST to React elements, so the only construct
//    that can execute anything is a link's href — which is why `javascript:` and `data:` are
//    asserted absent rather than assumed handled downstream.

import { describe, expect, it } from 'vitest'

import { parseInfoBody, type InfoBlock, type InfoInline } from './parse-body'

/** Flatten a block's inline runs to their visible text, for assertions about content survival. */
function textOf(block: InfoBlock): string {
  if (block.kind === 'image') return ''
  if (block.kind === 'bullets' || block.kind === 'steps') {
    return block.items.map((item) => item.map(inlineText).join('')).join(' | ')
  }
  return block.content.map(inlineText).join('')
}

function inlineText(run: InfoInline): string {
  return run.text
}

describe('parseInfoBody — block structure', () => {
  it('returns no blocks for an empty body', () => {
    // A draft may legitimately be empty (`info_articles_published_has_body` only binds published rows),
    // so this is a real state and not an edge case.
    expect(parseInfoBody('')).toEqual([])
    expect(parseInfoBody('   \n\n  \n')).toEqual([])
  })

  it('reads a heading', () => {
    const blocks = parseInfoBody('## Before anyone leaves')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.kind).toBe('heading')
    expect(textOf(blocks[0]!)).toBe('Before anyone leaves')
  })

  it('collects consecutive numbered lines into ONE ordered list', () => {
    // Four `<ol>`s of one item each would renumber every step to "1." — which on a lockdown procedure
    // is not a cosmetic problem.
    const blocks = parseInfoBody('1. Walk the trailers.\n2. Cap the fuel cans.\n3. Close the gate.')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.kind).toBe('steps')
    expect(blocks[0]?.kind === 'steps' && blocks[0].items).toHaveLength(3)
  })

  it('ignores the author’s numbers so a list renders in order', () => {
    // An author inserting a step in the middle types another `1.` rather than renumbering by hand. A
    // procedure that reads "1, 2, 2, 3" on a tablet reads as broken software.
    const blocks = parseInfoBody('1. First\n1. Second\n1. Third')
    expect(blocks[0]?.kind === 'steps' && blocks[0].items).toHaveLength(3)
    expect(textOf(blocks[0]!)).toBe('First | Second | Third')
  })

  it('accepts both `1.` and `1)`', () => {
    expect(parseInfoBody('1) One\n2) Two')[0]?.kind).toBe('steps')
  })

  it('collects bullets into one unordered list, with either marker', () => {
    const blocks = parseInfoBody('- Hamstrings\n* Lower back')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.kind).toBe('bullets')
    expect(blocks[0]?.kind === 'bullets' && blocks[0].items).toHaveLength(2)
  })

  it('starts a NEW list when the marker changes, rather than merging them', () => {
    // Merging would render ordered steps as bullets and silently lose the ordering the author meant.
    const blocks = parseInfoBody('- A bullet\n1. A step')
    expect(blocks.map((b) => b.kind)).toEqual(['bullets', 'steps'])
  })

  it('closes a list when prose follows it', () => {
    const blocks = parseInfoBody('- One\n- Two\nThis is a sentence.')
    expect(blocks.map((b) => b.kind)).toEqual(['bullets', 'paragraph'])
  })

  it('separates blocks on a blank line', () => {
    const blocks = parseInfoBody('First para.\n\nSecond para.')
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'paragraph'])
  })

  it('reflows a hard-wrapped paragraph instead of breaking mid-sentence', () => {
    // The author's editor width is not a formatting decision. Joining with a space means a paragraph
    // wrapped at 80 columns does not render with ragged breaks at arm's length on a tablet.
    expect(textOf(parseInfoBody('The compressor tank\nvalve is at the bottom.')[0]!)).toBe(
      'The compressor tank valve is at the bottom.',
    )
  })

  it('reads an image reference by sort order', () => {
    const blocks = parseInfoBody('[image:2]')
    expect(blocks[0]).toEqual({ kind: 'image', sortOrder: 2 })
  })

  it('treats an image reference with text around it as prose, not an image', () => {
    // The pattern is anchored to the whole line on purpose: a sentence mentioning `[image:1]` is
    // discussing the syntax, not placing an image.
    expect(parseInfoBody('See [image:1] below')[0]?.kind).toBe('paragraph')
  })
})

describe('parseInfoBody — inline runs', () => {
  it('reads bold', () => {
    const blocks = parseInfoBody('Do **not** bounce.')
    const content = blocks[0]?.kind === 'paragraph' ? blocks[0].content : []
    expect(content.map((r) => r.kind)).toEqual(['text', 'strong', 'text'])
    expect(textOf(blocks[0]!)).toBe('Do not bounce.')
  })

  it('links a bare URL and uses it as its own label', () => {
    const blocks = parseInfoBody('Manual: https://example.com/manual.pdf')
    const link = blocks[0]?.kind === 'paragraph' ? blocks[0].content.find((r) => r.kind === 'link') : undefined
    expect(link).toEqual({
      kind: 'link',
      href: 'https://example.com/manual.pdf',
      text: 'https://example.com/manual.pdf',
    })
  })

  it('does NOT linkify a javascript: or data: URL', () => {
    // A link's href is the one construct in this AST that can execute anything, so the refusal is here
    // rather than trusted to the renderer. Both must survive as visible TEXT — dropping them would
    // hide from the author that what they typed is not a link.
    for (const hostile of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>']) {
      const blocks = parseInfoBody(`Click ${hostile}`)
      const runs = blocks[0]?.kind === 'paragraph' ? blocks[0].content : []
      expect(runs.some((r) => r.kind === 'link')).toBe(false)
      expect(textOf(blocks[0]!)).toContain(hostile)
    }
  })

  it('keeps HTML as literal text, because nothing here becomes markup', () => {
    // The renderer emits React elements and React escapes text children, so this is belt-and-braces —
    // but it is the assertion that would catch someone "improving" the renderer with
    // dangerouslySetInnerHTML.
    const blocks = parseInfoBody('<script>alert("x")</script>')
    expect(blocks[0]?.kind).toBe('paragraph')
    expect(textOf(blocks[0]!)).toBe('<script>alert("x")</script>')
    expect(blocks[0]?.kind === 'paragraph' && blocks[0].content.every((r) => r.kind === 'text')).toBe(
      true,
    )
  })

  it('leaves an unclosed bold marker as text rather than swallowing the rest', () => {
    // The failure mode worth avoiding: a stray `**` making the remainder of a procedure vanish.
    expect(textOf(parseInfoBody('Cap the **fuel cans')[0]!)).toBe('Cap the **fuel cans')
  })
})

describe('parseInfoBody — the parse never fails', () => {
  it('renders unsupported syntax as the text the author typed', () => {
    // Tables, code fences, h1, blockquotes, footnotes: all deliberately unsupported, and all must
    // arrive as readable prose rather than as an error or as nothing.
    for (const input of [
      '| a | b |\n| - | - |',
      '```js\nconst x = 1\n```',
      '# An h1',
      '> A quote',
      '[a link](https://example.com)',
      '~~struck~~',
    ]) {
      const blocks = parseInfoBody(input)
      expect(blocks.length, input).toBeGreaterThan(0)
      // Nothing throws, and the content is still on screen somewhere.
      expect(blocks.map(textOf).join(' '), input).not.toBe('')
    }
  })

  it('survives \\r\\n from a Windows machine or a phone note', () => {
    // A trailing \r defeats every `$`-anchored pattern, so a numbered list pasted from Notes would have
    // rendered as prose with no explanation — the same class of bug as crew-note newline handling.
    const blocks = parseInfoBody('## Heading\r\n\r\n1. One\r\n2. Two')
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'steps'])
  })

  it('never emits an EMPTY heading, whichever way the author strands the marker', () => {
    // An empty heading renders as a blank gap, which reads as a rendering bug rather than a stray
    // keystroke.
    //
    // All three stranded forms land in the PARAGRAPH branch, not the heading branch — the line is
    // trimmed before the patterns run, so `## ` and `##   ` are both `##` by then and
    // HEADING_PATTERN's required whitespace is gone. The empty-capture guard inside the heading branch
    // is therefore belt-and-braces rather than the thing doing the work here, which is worth knowing
    // before anyone "simplifies" either one.
    //
    // Falling through to a paragraph is the RIGHT outcome: the author sees the `##` they typed and can
    // see what to fix, where a silently dropped line just looks like the app ate it.
    for (const input of ['##', '##   ', '## ']) {
      const blocks = parseInfoBody(input)
      expect(
        blocks.some((b) => b.kind === 'heading'),
        input,
      ).toBe(false)
      expect(blocks.map(textOf).join(''), input).toBe('##')
    }

    // And the marker still works when there is something after it.
    expect(parseInfoBody('## Real')[0]?.kind).toBe('heading')
  })

  it('handles a body that is only whitespace-padded markers', () => {
    expect(() => parseInfoBody('   -   \n   1.   ')).not.toThrow()
  })

  it('does not throw on a long or pathological body', () => {
    expect(() => parseInfoBody('- item\n'.repeat(2_000))).not.toThrow()
    expect(() => parseInfoBody('**'.repeat(1_000))).not.toThrow()
    expect(() => parseInfoBody('a'.repeat(50_000))).not.toThrow()
  })
})
