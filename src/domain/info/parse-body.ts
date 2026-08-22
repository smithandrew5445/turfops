// THE ARTICLE BODY PARSER — a small fixed markdown subset, in / out, no framework (ADR-0001).
//
// WHY WE PARSE AT ALL, AND WHY WE WROTE IT.
//
// The reader decides this. A gloved crew member in sunlight reading an end-of-day lockdown procedure
// needs NUMBERED STEPS in large type with clear boundaries — the failure mode of a wall of prose is a
// step being skipped because it merged visually with the one above, and here the skipped step is a
// fuel cap or an unlocked gate. Structure is the readability, not decoration.
//
// So plain text is out. That leaves markdown or rich text, and both of the usual answers bring a
// dependency whose configuration IS the security of the feature:
//
//   - A markdown library (remark, markdown-it) allows HTML passthrough, so it needs rehype-sanitize
//     or DOMPurify behind it. That is two dependencies, and the sanitizer's allowlist is business
//     logic — the same argument public/sw.js makes for hand-writing the caching policy rather than
//     taking Workbox. CLAUDE.md's standing rule is to reject a dependency that cannot be swapped
//     without touching business logic.
//   - Rich text means storing HTML and rendering it through `dangerouslySetInnerHTML`, which makes a
//     sanitizer bypass the whole game. It is also a genuinely bad authoring experience: a busy owner
//     fighting a floating format bar with one thumb in a truck cab writes one article and never a
//     second.
//
// This module returns a small AST that the renderer maps to REACT ELEMENTS. React escapes text
// children by construction, so there is no code path from stored text to markup — the XSS surface is
// structurally absent rather than sanitized, which is a stronger claim than any allowlist.
//
// THE PARSE NEVER FAILS. An unrecognised line becomes a paragraph. That is the property that makes
// this viable for an author on a phone: they are never blocked by syntax, they just get less
// formatting than they hoped for. A parser that could reject input would send the owner back to their
// notes app, and an article that lives in a notes app is not in the binder.

/** A run of inline content. `strong` is the only mark; a link carries its own href. */
export type InfoInline =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'strong'; readonly text: string }
  | { readonly kind: 'link'; readonly href: string; readonly text: string }

export type InfoBlock =
  | { readonly kind: 'heading'; readonly content: readonly InfoInline[] }
  | { readonly kind: 'paragraph'; readonly content: readonly InfoInline[] }
  | { readonly kind: 'bullets'; readonly items: readonly (readonly InfoInline[])[] }
  | { readonly kind: 'steps'; readonly items: readonly (readonly InfoInline[])[] }
  /** `[image:N]` — N is the image's `sort_order`, resolved by the caller against the row set. */
  | { readonly kind: 'image'; readonly sortOrder: number }

/**
 * Only `http` and `https`. This is the one place a URL from stored text becomes an `href`, so
 * `javascript:` and `data:` are refused here rather than trusted to the renderer — a link is the
 * single inline construct capable of executing anything.
 */
const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/g

const HEADING_PATTERN = /^##\s+(.*)$/
const BULLET_PATTERN = /^[-*]\s+(.*)$/
// `1.` or `1)`. The NUMBER IS IGNORED and the list is renumbered on render: an author who inserts a
// step in the middle types another `1.` rather than renumbering by hand, and a procedure that reads
// "1, 2, 2, 3" on a tablet reads as broken software.
const STEP_PATTERN = /^\d+[.)]\s+(.*)$/
const IMAGE_PATTERN = /^\[image:(\d+)\]$/
const STRONG_PATTERN = /\*\*([^*]+)\*\*/g

/**
 * Split one line into text, bold runs and links.
 *
 * Bold first, then URLs inside the remaining text. Nesting is not supported and does not need to be —
 * a bolded link in a shop procedure is a formatting flourish nobody will miss, and supporting it
 * doubles the state this function carries.
 */
function parseInline(line: string): readonly InfoInline[] {
  const out: InfoInline[] = []

  let cursor = 0
  for (const match of line.matchAll(STRONG_PATTERN)) {
    const at = match.index
    if (at > cursor) out.push(...linkify(line.slice(cursor, at)))
    // `match[1]` is the captured text; the pattern requires at least one non-`*` character.
    out.push({ kind: 'strong', text: match[1] ?? '' })
    cursor = at + match[0].length
  }
  if (cursor < line.length) out.push(...linkify(line.slice(cursor)))

  return out
}

/** Bare URLs become links; everything else stays text. */
function linkify(text: string): readonly InfoInline[] {
  const out: InfoInline[] = []
  let cursor = 0

  for (const match of text.matchAll(URL_PATTERN)) {
    const at = match.index
    if (at > cursor) out.push({ kind: 'text', text: text.slice(cursor, at) })
    const href = match[0]
    // The URL is its own label. `[text](url)` is deliberately unsupported: it is the syntax people get
    // wrong on a phone keyboard, and a bare URL is honest about where it goes.
    out.push({ kind: 'link', href, text: href })
    cursor = at + href.length
  }
  if (cursor < text.length) out.push({ kind: 'text', text: text.slice(cursor) })

  return out
}

/**
 * Parse an article body into blocks.
 *
 * Blank lines separate blocks. Consecutive bullet or step lines collect into one list, so an author
 * does not need to know that a list is a single construct.
 */
export function parseInfoBody(body: string): readonly InfoBlock[] {
  const blocks: InfoBlock[] = []

  // Normalise line endings first. A body pasted from a Windows machine or a phone note arrives with
  // \r\n, and a trailing \r would defeat every `$`-anchored pattern above — the line would fall
  // through to "paragraph" and the author would see their numbered list render as prose with no
  // explanation. Same class of bug as the crew-note newline handling in properties.schema.ts.
  const lines = body.replace(/\r\n?/g, '\n').split('\n')

  // The list currently being collected, if any. Bullets and steps are accumulated rather than emitted
  // per line so that four `- ` lines become one `<ul>` and not four.
  let listKind: 'bullets' | 'steps' | null = null
  let listItems: (readonly InfoInline[])[] = []
  // Paragraph lines are joined with a space, so a hard-wrapped paragraph reflows instead of breaking
  // mid-sentence at whatever width the author's editor happened to be.
  let paragraphLines: string[] = []

  function flushList(): void {
    if (listKind === null || listItems.length === 0) {
      listKind = null
      listItems = []
      return
    }
    blocks.push(
      listKind === 'bullets'
        ? { kind: 'bullets', items: listItems }
        : { kind: 'steps', items: listItems },
    )
    listKind = null
    listItems = []
  }

  function flushParagraph(): void {
    if (paragraphLines.length === 0) return
    const text = paragraphLines.join(' ').trim()
    paragraphLines = []
    if (text === '') return
    blocks.push({ kind: 'paragraph', content: parseInline(text) })
  }

  function flushAll(): void {
    flushParagraph()
    flushList()
  }

  for (const raw of lines) {
    const line = raw.trim()

    if (line === '') {
      flushAll()
      continue
    }

    const heading = HEADING_PATTERN.exec(line)
    if (heading) {
      flushAll()
      const text = (heading[1] ?? '').trim()
      // `##` with nothing after it is not a heading. Emitting an empty one would render a blank gap
      // that looks like a rendering bug rather than an author's stray keystroke.
      if (text !== '') blocks.push({ kind: 'heading', content: parseInline(text) })
      continue
    }

    const image = IMAGE_PATTERN.exec(line)
    if (image) {
      flushAll()
      // The digits matched, so this cannot be NaN.
      blocks.push({ kind: 'image', sortOrder: Number(image[1]) })
      continue
    }

    const bullet = BULLET_PATTERN.exec(line)
    if (bullet) {
      flushParagraph()
      // A bullet directly after a numbered list starts a NEW list rather than joining it — mixing them
      // in one block would render steps as bullets and lose the ordering the author meant.
      if (listKind !== 'bullets') flushList()
      listKind = 'bullets'
      listItems.push(parseInline((bullet[1] ?? '').trim()))
      continue
    }

    const step = STEP_PATTERN.exec(line)
    if (step) {
      flushParagraph()
      if (listKind !== 'steps') flushList()
      listKind = 'steps'
      listItems.push(parseInline((step[1] ?? '').trim()))
      continue
    }

    // ANYTHING ELSE IS A PARAGRAPH. This is the branch that makes the parser total: unsupported
    // syntax — a table, a code fence, an `# h1`, a stray bracket — renders as the text the author
    // typed rather than as an error or as nothing.
    //
    // A non-list line while a list is open closes the list: a paragraph after three bullets is a
    // paragraph, not a fourth bullet.
    flushList()
    paragraphLines.push(line)
  }

  flushAll()
  return blocks
}
