import test from 'node:test'
import assert from 'node:assert/strict'

import {
  SourcesController,
} from '../../../src/main/lib/content-fetch/sources-controller.ts'
import type { ResolvedAttachmentContent } from '../../../../../packages/contracts/src/index.ts'

const att = (
  hash: string,
  url: string,
  title: string,
  body: string,
): ResolvedAttachmentContent => ({
  descriptor: { kind: 'browser-tab', tabId: 'tab:1', tabIds: ['tab:1'], url, favicon: 'https://x/fav.ico' },
  canonicalUrl: url,
  urlTransformHash: hash,
  title,
  contentMarkdown: body,
  methods: ['generic'],
  conversionStrategy: 'convertHTMLToMarkdown',
  linkStyle: 'inline',
  fetchedAt: 0,
  truncated: false,
})

test('addScraped assigns sequential 1-based source ids', () => {
  const ctrl = new SourcesController()
  const a = ctrl.addScraped(att('h1', 'https://a.com', 'A', 'body a'))
  const b = ctrl.addScraped(att('h2', 'https://b.com', 'B', 'body b'))
  assert.equal(a.sourceId, 1)
  assert.equal(b.sourceId, 2)
})

test('addScraped dedupes by urlTransformHash', () => {
  const ctrl = new SourcesController()
  const a1 = ctrl.addScraped(att('hX', 'https://a.com', 'A', 'body a'))
  const a2 = ctrl.addScraped(att('hX', 'https://a-mirror.com', 'A copy', 'updated body'))
  assert.equal(a2.sourceId, a1.sourceId)
  assert.equal(ctrl.size(), 1)
})

test('snippet preserves favicon + 280-char preview', () => {
  const ctrl = new SourcesController()
  const longBody = 'word '.repeat(200)
  const r = ctrl.addScraped(att('h1', 'https://a.com', 'A', longBody))
  assert.ok(r.snippet.length <= 280)
  assert.equal(r.favicon, 'https://x/fav.ico')
})

test('hydrateCitations resolves [src:N] markers and returns ranges', () => {
  const ctrl = new SourcesController()
  ctrl.addScraped(att('h1', 'https://a.com', 'A', 'body'))
  ctrl.addScraped(att('h2', 'https://b.com', 'B', 'body'))
  const text = 'See [src:1] and [src:2] for context.'
  const out = ctrl.hydrateCitations(text)
  assert.equal(out.citations.length, 2)
  assert.equal(out.citations[0].sourceId, 1)
  assert.equal(out.citations[1].sourceId, 2)
  assert.equal(out.text.slice(out.citations[0].range.start, out.citations[0].range.end), '[src:1]')
})

test('hydrateCitations skips unknown ids without throwing', () => {
  const ctrl = new SourcesController()
  ctrl.addScraped(att('h1', 'https://a.com', 'A', 'body'))
  const out = ctrl.hydrateCitations('nope [src:5] missing')
  assert.equal(out.citations.length, 0)
})

test('toJSON round-trips into a fresh controller', () => {
  const ctrl = new SourcesController()
  ctrl.addScraped(att('h1', 'https://a.com', 'A', 'a'))
  ctrl.addScraped(att('h2', 'https://b.com', 'B', 'b'))
  const restored = new SourcesController(ctrl.toJSON())
  assert.equal(restored.size(), 2)
  assert.equal(restored.getById(1)?.title, 'A')
  assert.equal(restored.getByHash('h2')?.canonicalUrl, 'https://b.com')
})
