import test from 'node:test'
import assert from 'node:assert/strict'

import {
  tokenizeCitationText,
  type CitationSourceSnapshot,
} from '../../../src/renderer/features/chat/components/citation-hydration-helpers.ts'

const SOURCES: CitationSourceSnapshot[] = [
  {
    sourceId: 1,
    title: 'Foo',
    canonicalUrl: 'https://foo.com',
    favicon: 'https://foo.com/fav.ico',
    snippet: 'foo body',
  },
  {
    sourceId: 2,
    title: 'Bar',
    canonicalUrl: 'https://bar.com',
    snippet: 'bar body',
  },
]

test('tokenizeCitationText splits text around citation markers', () => {
  const tokens = tokenizeCitationText('See [src:1] and [src:2] for details.', SOURCES)
  assert.equal(tokens.length, 5)
  assert.deepEqual(tokens.map((t) => t.kind), ['text', 'cite', 'text', 'cite', 'text'])
  if (tokens[1].kind === 'cite') {
    assert.equal(tokens[1].sourceId, 1)
    assert.equal(tokens[1].source?.title, 'Foo')
  }
})

test('tokenizeCitationText emits a cite token with null source for unknown ids', () => {
  const tokens = tokenizeCitationText('Look at [src:99].', SOURCES)
  const cite = tokens.find((t) => t.kind === 'cite')
  assert.ok(cite && cite.kind === 'cite')
  assert.equal(cite.sourceId, 99)
  assert.equal(cite.source, null)
})

test('tokenizeCitationText handles text with no citations as a single text token', () => {
  const tokens = tokenizeCitationText('Just plain text here.', SOURCES)
  assert.equal(tokens.length, 1)
  assert.equal(tokens[0].kind, 'text')
})

test('tokenizeCitationText handles text starting AND ending with a citation', () => {
  const tokens = tokenizeCitationText('[src:1] middle [src:2]', SOURCES)
  assert.deepEqual(tokens.map((t) => t.kind), ['cite', 'text', 'cite'])
})
