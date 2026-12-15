import { describe, expect, it } from 'vitest'
import vectors from '@shared/vectors/markdown.json'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown, listTree, parseBlocks, parseInline, type Block, type Span } from './Markdown'

/** The shape the shared vectors (and the Mac app) describe: items in order, without depths. */
const shared = (blocks: Block[]) =>
  blocks.map((b) => {
    if (b.type === 'ul' || b.type === 'ol') return { type: b.type, items: b.items }
    if (b.type === 'h') return { type: 'h', text: b.text }
    return b
  })

// The Mac app runs the same file (PerydaKit MarkdownTests), so both read Pery's answers alike.
describe('Markdown, as shared with the Mac app', () => {
  it.each(vectors.blocks.map((c) => [c.name, c] as const))('blocks: %s', (_, c) => {
    expect(shared(parseBlocks(c.text))).toEqual(c.blocks as Block[])
  })

  it.each(vectors.inline.map((c) => [c.name, c] as const))('inline: %s', (_, c) => {
    expect(parseInline(c.text)).toEqual(c.spans as Span[])
  })
})

// Audit 15 Nov (WW-1): text a backup can carry must not freeze the page. Before the fix 200 kB of
// "![a](" took about 26 s in one parse.
describe('Markdown on hostile text', () => {
  const time = (f: () => unknown) => {
    const start = performance.now()
    f()
    return performance.now() - start
  }
  /** The faster of two runs, so a busy machine's pause does not count. */
  const best = (f: () => unknown) => Math.min(time(f), time(f))
  // Four times the text takes about four times as long when parsing is linear, sixteen times when it is
  // quadratic. Comparing growth instead of wall-clock time keeps this test right on a loaded machine
  // (audit 15 Nov, WR-4); the floor ignores timings too small to measure.
  const linear = (small: number, large: number) => expect(large).toBeLessThan(Math.max(small * 8, 60))

  it('reads unclosed links and images in linear time', () => {
    for (const unit of ['![a](', '[a']) {
      linear(best(() => parseInline(unit.repeat(10_000))), best(() => parseInline(unit.repeat(40_000))))
    }
  })

  it('reads a heading line full of spaces in linear time', () => {
    linear(best(() => parseBlocks(`# a${' '.repeat(10_000)}b`)), best(() => parseBlocks(`# a${' '.repeat(40_000)}b`)))
    expect(parseBlocks(`# a${' '.repeat(10)}b`)).toEqual([{ type: 'h', text: `a${' '.repeat(10)}b`, level: 1 }])
  })

  it('keeps reading headings as before', () => {
    expect(shared(parseBlocks('# Title ##'))).toEqual([{ type: 'h', text: 'Title' }])
    expect(shared(parseBlocks('## Title#'))).toEqual([{ type: 'h', text: 'Title#' }])
    expect(shared(parseBlocks('# ##'))).toEqual([{ type: 'h', text: '##' }])
    expect(shared(parseBlocks('####### seven'))).toEqual([{ type: 'p', text: '####### seven' }])
    expect(shared(parseBlocks('#no space'))).toEqual([{ type: 'p', text: '#no space' }])
  })

  it('still keeps the words of a normal link', () => {
    expect(parseInline('see [the page](https://example.com) here')).toEqual([{ text: 'see the page here' }])
  })
})

// 15 Dec 2026 (owner): an answer full of bullets, where headings and their parts looked alike.
describe('Nested lists and grouped items', () => {
  const tree = (text: string) => {
    const lists = parseBlocks(text).filter((b): b is Extract<Block, { type: 'ul' | 'ol' }> => b.type === 'ul' || b.type === 'ol')
    return listTree(lists)
  }
  const shape = (groups: ReturnType<typeof listTree>): unknown =>
    groups.map((g) => ({ [g.type]: g.items.map((it) => (it.children.length ? { [it.text]: shape(it.children) } : it.text)) }))

  it('keeps indented items under their parent, at 2, 3 or 4 spaces', () => {
    for (const pad of ['  ', '   ', '    ']) {
      expect(shape(tree(`- bir\n${pad}- alt bir\n${pad}- alt iki\n- iki`))).toEqual([{ ul: [{ bir: [{ ul: ['alt bir', 'alt iki'] }] }, 'iki'] }])
    }
  })

  it('puts bullets indented under a numbered item inside it', () => {
    expect(shape(tree('1. bir\n   - a\n   - b\n2. iki'))).toEqual([{ ol: [{ bir: [{ ul: ['a', 'b'] }] }, 'iki'] }])
  })

  it('draws a numbered list with bullets under its items as one list (numbering goes on)', () => {
    const html = renderToStaticMarkup(createElement(Markdown, { text: '1. bir\n   - a\n2. iki\n   - b\n3. üç' }))
    expect(html.match(/<ol/g)).toHaveLength(1)
    expect(html.match(/<li/g)).toHaveLength(5)
  })

  it('draws a bold title with its parts as a group, without a bullet', () => {
    const html = renderToStaticMarkup(createElement(Markdown, { text: '---\n\n- **Başlık**\n- **Ne zaman:** şimdi' }))
    expect(html).toContain('md-group-title')
    expect(html).toContain('md-sections')
    expect(html).not.toContain('<hr')
  })

  it('reads a flat "bold title, then labelled parts" list as groups', () => {
    const text = [
      '- **Somut ana inmek**',
      '- **Ne zaman:** Danışan genel konuştuğunda.',
      '- **Klinik Örnek:** "En son ne zaman?"',
      '- **Olayı yavaşlatmak (Ağır Çekim)**',
      '- **Ne zaman:** Duygu patlaması varsa.',
    ].join('\n')
    expect(shape(tree(text))).toEqual([
      {
        ul: [
          { '**Somut ana inmek**': [{ ul: ['**Ne zaman:** Danışan genel konuştuğunda.', '**Klinik Örnek:** "En son ne zaman?"'] }] },
          { '**Olayı yavaşlatmak (Ağır Çekim)**': [{ ul: ['**Ne zaman:** Duygu patlaması varsa.'] }] },
        ],
      },
    ])
  })

  it('leaves an ordinary list with bold terms as it is', () => {
    expect(shape(tree('- **Kavram** bir şeydir.\n- **Başka** bir şey.'))).toEqual([{ ul: ['**Kavram** bir şeydir.', '**Başka** bir şey.'] }])
  })

  it('stays linear on a deeply indented list', () => {
    const lines = Array.from({ length: 20_000 }, (_, i) => `${' '.repeat((i % 8) * 2)}- madde ${i}`).join('\n')
    const start = performance.now()
    tree(lines)
    expect(performance.now() - start).toBeLessThan(2000)
  })
})
