import test from 'node:test'
import assert from 'node:assert/strict'

import { htmlToMarkdown } from '../../../src/main/lib/content-fetch/fetchers/html-to-markdown.ts'

test('flat <ol> renders as a numbered list', () => {
  const html = '<ol><li>First</li><li>Second</li><li>Third</li></ol>'
  const out = htmlToMarkdown(html)
  assert.match(out, /(^|\n)1\. First(\n|$)/)
  assert.match(out, /(^|\n)2\. Second(\n|$)/)
  assert.match(out, /(^|\n)3\. Third(\n|$)/)
  assert.doesNotMatch(out, /^- First$/m)
})

test('<ul> still renders as bullets', () => {
  const html = '<ul><li>Alpha</li><li>Beta</li></ul>'
  const out = htmlToMarkdown(html)
  assert.match(out, /(^|\n)- Alpha(\n|$)/)
  assert.match(out, /(^|\n)- Beta(\n|$)/)
  assert.doesNotMatch(out, /^1\. Alpha$/m)
})

test('<ol> followed by <ol> restarts numbering each list', () => {
  const html = '<ol><li>A</li><li>B</li></ol><ol><li>X</li><li>Y</li></ol>'
  const out = htmlToMarkdown(html)
  assert.match(out, /(^|\n)1\. A(\n|$)/)
  assert.match(out, /(^|\n)2\. B(\n|$)/)
  assert.match(out, /(^|\n)1\. X(\n|$)/)
  assert.match(out, /(^|\n)2\. Y(\n|$)/)
})

test('<ul> nested inside <ol> keeps inner items as bullets', () => {
  const html = '<ol><li>One <ul><li>Sub</li></ul></li><li>Two</li></ol>'
  const out = htmlToMarkdown(html)
  assert.match(out, /(^|\n)1\. One/)
  assert.match(out, /(^|\n)2\. Two(\n|$)/)
  assert.match(out, /(^|\n)- Sub(\n|$)/)
})

test('nested <ol> inside <ol> numbers each list independently', () => {
  const html = '<ol><li>Outer1 <ol><li>Inner1</li><li>Inner2</li></ol></li><li>Outer2</li></ol>'
  const out = htmlToMarkdown(html)
  assert.match(out, /(^|\n)1\. Outer1/)
  assert.match(out, /(^|\n)2\. Outer2(\n|$)/)
  assert.match(out, /(^|\n)1\. Inner1(\n|$)/)
  assert.match(out, /(^|\n)2\. Inner2(\n|$)/)
})

test('<ol> preserves inline formatting inside items', () => {
  const html = '<ol><li><strong>Bold</strong></li><li><em>Italic</em></li></ol>'
  const out = htmlToMarkdown(html)
  assert.match(out, /(^|\n)1\. \*\*Bold\*\*(\n|$)/)
  assert.match(out, /(^|\n)2\. \*Italic\*(\n|$)/)
})
