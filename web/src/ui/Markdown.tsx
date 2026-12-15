import { Fragment, memo, type ReactNode } from 'react'

/**
 * A small, safe renderer for Pery's answers: paragraphs, headings, bullet and numbered lists, quotes,
 * lines (`---`), and bold, italic and inline code. It builds React elements only; no HTML from the
 * provider is ever inserted, and a link or image keeps its words but not its address. The Mac app
 * follows the same rules (PerydaKit Markdown.swift); both are checked against
 * shared/vectors/markdown.json.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  // Text this long is not an answer Pery wrote (answers are capped far below); it can only come from a
  // backup. It is shown as plain paragraphs, so no parsing can hold up the page (audit 15 Nov, WW-1).
  if (text.length > PLAIN_ABOVE) {
    return (
      <>
        {text.split(/\n{2,}/).map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </>
    )
  }
  const blocks = parseBlocks(text)
  const nodes: ReactNode[] = []
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!
    if (b.type === 'ul' || b.type === 'ol') {
      // Lists next to each other (say a numbered list with bullets indented under it) are one tree.
      const run: ListBlock[] = [b]
      // A first-level list of the run's own kind after indented items goes on with the same list.
      const goesOn = (next: Block) => isList(next) && (Boolean(next.levels?.[0]) || next.type === b.type)
      while (i + 1 < blocks.length && goesOn(blocks[i + 1]!)) run.push(blocks[++i] as ListBlock)
      nodes.push(<Fragment key={i}>{renderTree(listTree(run))}</Fragment>)
    } else if (b.type === 'h') {
      nodes.push(
        <p key={i} className={`md-heading${(b.level ?? 3) <= 2 ? ' md-heading-major' : ''}`}>
          {inline(b.text)}
        </p>,
      )
    } else if (b.type === 'quote') nodes.push(<blockquote key={i}>{inline(b.text)}</blockquote>)
    // A line before anything else or after everything says nothing; models often open with one.
    else if (b.type === 'hr') {
      if (i > 0 && i < blocks.length - 1) nodes.push(<hr key={i} className="md-rule" />)
    }
    else nodes.push(<p key={i}>{inline(b.text)}</p>)
  }
  return <>{nodes}</>
})

type ListBlock = Extract<Block, { type: 'ul' | 'ol' }>
const isList = (b: Block): b is ListBlock => b.type === 'ul' || b.type === 'ol'

/** A list item and the items indented under it. */
export interface ListNode {
  text: string
  children: ListGroup[]
}
/** A run of items of one kind (bullets or numbers) at one depth. */
export interface ListGroup {
  type: 'ul' | 'ol'
  items: ListNode[]
}

/** Only bold: "**Somut ana inmek**" (a trailing colon allowed). */
const ALL_BOLD = /^\*\*[^*]+\*\*:?$/
/** Starts with a bold label: "**Ne zaman:** …". */
const LABELLED = /^\*\*[^*]{1,48}:\*\*\s*\S|^\*\*[^*]{1,48}\*\*:\s*\S/

/**
 * The tree the items' depths describe. A first-level item that is only bold and is followed by
 * labelled items ("**Ne zaman:** …") at the same depth is the heading of those items: models often
 * write a group flat, and its parts then read as children of the heading, not as its peers.
 */
export function listTree(run: readonly ListBlock[]): ListGroup[] {
  const roots: ListGroup[] = []
  // The open item at each depth.
  const open: ListNode[] = []
  for (const block of run) {
    block.items.forEach((text, k) => {
      const level = Math.min(block.levels?.[k] ?? 0, open.length)
      const node: ListNode = { text, children: [] }
      const siblings = level === 0 ? roots : open[level - 1]!.children
      const group = siblings[siblings.length - 1]
      if (group && group.type === block.type) group.items.push(node)
      else siblings.push({ type: block.type, items: [node] })
      open.length = level
      open.push(node)
    })
  }
  return roots.map(regroup)
}

function regroup(group: ListGroup): ListGroup {
  const items: ListNode[] = []
  // A bold-only item written flat: the labelled items after it are gathered under it.
  let head: ListNode | null = null
  for (const item of group.items) {
    item.children = item.children.map(regroup)
    const text = item.text.trim()
    if (ALL_BOLD.test(text) && !item.children.length) {
      head = item
      items.push(item)
    } else if (head && !item.children.length && LABELLED.test(text)) {
      if (!head.children.length) head.children.push({ type: 'ul', items: [] })
      head.children[0]!.items.push(item)
    } else {
      head = null
      items.push(item)
    }
  }
  return { type: group.type, items }
}

function renderTree(groups: readonly ListGroup[], depth = 0): ReactNode {
  return groups.map((g, i) => {
    const Tag = g.type
    // A list made only of headings with their parts reads as sections, without bullets.
    const sections = depth === 0 && g.items.every((it) => ALL_BOLD.test(it.text.trim()) && it.children.length > 0)
    return (
      <Tag key={i} className={sections ? 'md-sections' : depth > 0 ? 'md-sublist' : undefined}>
        {g.items.map((it, j) => {
          const isHead = ALL_BOLD.test(it.text.trim()) && it.children.length > 0
          return (
            <li key={j} className={isHead ? 'md-group' : undefined}>
              {isHead ? <span className="md-group-title">{inline(it.text.trim().replace(/:$/, ''))}</span> : inline(it.text)}
              {it.children.length > 0 && renderTree(it.children, depth + 1)}
            </li>
          )
        })}
      </Tag>
    )
  })
}

/** Longer text is shown without Markdown. */
export const PLAIN_ABOVE = 200_000

export type Block =
  | { type: 'p'; text: string }
  /** `level`: 1–6 from "#"s, absent for a line underlined with = or -. */
  | { type: 'h'; text: string; level?: number }
  | { type: 'quote'; text: string }
  /** `levels`: each item's depth (0 = not indented), for nested lists. The shared vectors (and the Mac
   * app, until it draws nesting) read only `items`, in the same order. */
  | { type: 'ul'; items: string[]; levels?: number[] }
  | { type: 'ol'; items: string[]; levels?: number[] }
  | { type: 'hr' }

const SETEXT = /^\s*(?:={2,}|-{2,})\s*$/
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/
const BULLET = /^\s*[-*•+]\s+(.*)$/
const NUMBER = /^\s*\d+[.)]\s+(.*)$/
const QUOTE = /^\s*>\s?(.*)$/
const INDENTED = /^\s+\S/

/**
 * "# Title" or "### Title ###": the heading's words, or null. Read by hand rather than with one
 * regular expression, which took quadratic time on a heading line full of spaces (audit 15 Nov, WW-1).
 */
function heading(line: string): { text: string; level: number } | null {
  const l = line.trim()
  let hashes = 0
  while (hashes < l.length && l[hashes] === '#') hashes++
  if (hashes < 1 || hashes > 6 || hashes >= l.length || !/\s/.test(l[hashes]!)) return null
  const body = l.slice(hashes).trim()
  // Closing hashes go when a space stands before them ("# Title ##"); "# ##" keeps them as the title.
  let end = body.length
  while (end > 0 && body[end - 1] === '#') end--
  if (end < body.length && end > 0 && /\s/.test(body[end - 1]!)) return { text: body.slice(0, end).trimEnd(), level: hashes }
  return { text: body, level: hashes }
}

/** Leading spaces, a tab counting as four. */
function indentOf(line: string): number {
  let n = 0
  for (const ch of line) {
    if (ch === ' ') n += 1
    else if (ch === '\t') n += 4
    else break
  }
  return n
}

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let paragraph: string[] = []
  let previous: 'blank' | 'paragraph' | 'item' | 'quote' | 'other' = 'blank'
  // The indents of the list items open around the current one (deepest last), for their depth.
  let indents: number[] = []
  const depthFor = (indent: number): number => {
    if (!indents.length) {
      indents = [indent]
      return 0
    }
    if (indent > indents[indents.length - 1]! + 1 && indents.length < 4) {
      indents.push(indent)
      return indents.length - 1
    }
    while (indents.length > 1 && indent < indents[indents.length - 1]! - 1) indents.pop()
    return indents.length - 1
  }
  const flush = () => {
    if (paragraph.length) {
      blocks.push({ type: 'p', text: paragraph.join(' ') })
      indents = []
    }
    paragraph = []
  }
  for (const raw of lines) {
    const line = raw.trimEnd()
    const last = blocks[blocks.length - 1]
    if (!line.trim()) {
      flush()
      previous = 'blank'
      continue
    }
    if (paragraph.length && SETEXT.test(line)) {
      blocks.push({ type: 'h', text: paragraph.join(' ') })
      paragraph = []
      indents = []
      previous = 'other'
      continue
    }
    if (RULE.test(line)) {
      flush()
      blocks.push({ type: 'hr' })
      indents = []
      previous = 'other'
      continue
    }
    const head = heading(line)
    if (head !== null) {
      flush()
      blocks.push({ type: 'h', text: head.text, level: head.level })
      indents = []
      previous = 'other'
      continue
    }
    const bullet = BULLET.exec(line)
    const numbered = bullet ? null : NUMBER.exec(line)
    if (bullet || numbered) {
      flush()
      const type = bullet ? 'ul' : 'ol'
      const item = (bullet ?? numbered)![1]!
      const level = depthFor(indentOf(line))
      const current = blocks[blocks.length - 1]
      if (current && current.type === type) {
        current.items.push(item)
        current.levels!.push(level)
      } else blocks.push({ type, items: [item], levels: [level] })
      previous = 'item'
      continue
    }
    if (previous === 'item' && INDENTED.test(line) && last && (last.type === 'ul' || last.type === 'ol')) {
      // An indented line under a list item goes on with that item.
      last.items[last.items.length - 1] += ` ${line.trim()}`
      continue
    }
    const quote = QUOTE.exec(line)
    if (quote) {
      flush()
      indents = []
      const current = blocks[blocks.length - 1]
      if (previous === 'quote' && current && current.type === 'quote') current.text += ` ${quote[1]!}`
      else blocks.push({ type: 'quote', text: quote[1]! })
      previous = 'quote'
      continue
    }
    paragraph.push(line.trim())
    previous = 'paragraph'
  }
  flush()
  return blocks
}

export interface Span {
  text: string
  bold?: boolean
  italic?: boolean
  code?: boolean
}

/**
 * Bold italic, bold, italic, code, and links or images (their words only). A closing mark must follow a
 * letter, not a space, and an underscore inside a word is just an underscore. A link's words and address
 * have an upper length, so text full of unclosed "[" or "![a](" cannot take quadratic time (audit
 * 15 Nov, WW-1).
 */
const INLINE =
  /(\*\*\*[^*\s](?:[^*]*[^*\s])?\*\*\*|\*\*[^*\s](?:[^*]*[^*\s])?\*\*|__[^_\s](?:[^_]*[^_\s])?__|\*[^*\s](?:[^*]*[^*\s])?\*|(?<![\p{L}\p{N}])_[^_\s](?:[^_]*[^_\s])?_(?![\p{L}\p{N}])|`[^`]+`|!?\[[^\]]{1,200}\]\([^)\s]{0,500}\))/gu

export function parseInline(text: string): Span[] {
  const out: Span[] = []
  const add = (span: Span) => {
    if (!span.text) return
    const prev = out[out.length - 1]
    const plain = (s: Span) => !s.bold && !s.italic && !s.code
    if (prev && plain(prev) && plain(span)) prev.text += span.text
    else out.push(span)
  }
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    const token = m[0]
    const start = m.index ?? 0
    if (start > last) add({ text: text.slice(last, start) })
    if (token.startsWith('***')) add({ text: token.slice(3, -3), bold: true, italic: true })
    else if (token.startsWith('**') || token.startsWith('__')) add({ text: token.slice(2, -2), bold: true })
    else if (token.startsWith('`')) add({ text: token.slice(1, -1), code: true })
    else if (token.startsWith('[') || token.startsWith('![')) add({ text: token.slice(token.indexOf('[') + 1, token.indexOf(']')) })
    else add({ text: token.slice(1, -1), italic: true })
    last = start + token.length
  }
  if (last < text.length) add({ text: text.slice(last) })
  return out
}

function inline(text: string): ReactNode {
  return (
    <Fragment>
      {parseInline(text).map((s, i) => {
        if (s.code) return <code key={i}>{s.text}</code>
        let node: ReactNode = s.text
        if (s.italic) node = <em>{node}</em>
        if (s.bold) node = <strong>{node}</strong>
        return <Fragment key={i}>{node}</Fragment>
      })}
    </Fragment>
  )
}
