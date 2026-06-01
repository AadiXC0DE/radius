import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildLLMAttachmentPayload,
  type BucketedAttachments,
} from '../../../src/main/lib/content-fetch/attachment-content-llm.ts'
import {
  BUCKET_QUERY_TAB,
  BUCKET_SKILL_TAB,
  BUCKET_ALL_TAB,
  BUCKET_QUERY_FILE,
  bucketCountKey,
  bucketKey,
} from '../../../src/shared/content-fetch/attachment-bucket.ts'
import type { ResolvedAttachmentContent } from '../../../../../packages/contracts/src/index.ts'

const ATT = (title: string, body: string): ResolvedAttachmentContent => ({
  descriptor: { kind: 'browser-tab', tabId: 'tab:1', tabIds: ['tab:1'] },
  canonicalUrl: 'https://example.com/' + title,
  urlTransformHash: 'hash',
  title,
  contentMarkdown: body,
  methods: ['generic'],
  conversionStrategy: 'convertHTMLToMarkdown',
  linkStyle: 'inline',
  fetchedAt: 0,
  truncated: false,
})

test('buildLLMAttachmentPayload emits Dia-verbatim bucket key names', () => {
  assert.equal(bucketKey(BUCKET_QUERY_TAB), 'queryTabAttachments')
  assert.equal(bucketKey(BUCKET_SKILL_TAB), 'skillTabAttachments')
  assert.equal(bucketKey(BUCKET_ALL_TAB), 'allTabAttachments')
  assert.equal(bucketKey(BUCKET_QUERY_FILE), 'queryFileAttachments')
  assert.equal(bucketCountKey(BUCKET_QUERY_TAB), 'queryTabs')
  assert.equal(bucketCountKey(BUCKET_QUERY_FILE), 'queryFiles')
})

test('buildLLMAttachmentPayload populates count + list for every bucket', () => {
  const buckets: BucketedAttachments[] = [
    { bucket: BUCKET_QUERY_TAB, items: [ATT('A', 'body a'), ATT('B', 'body b')] },
    { bucket: BUCKET_SKILL_TAB, items: [ATT('S', 'skill body')] },
    { bucket: BUCKET_ALL_TAB, items: [] },
  ]
  const out = buildLLMAttachmentPayload({ buckets, maxTokens: 1000 })
  assert.equal(out.payload.queryTabs, 2)
  assert.equal(out.payload.skillTabs, 1)
  assert.equal(out.payload.allTabs, 0)
  assert.ok(Array.isArray(out.payload.queryTabAttachments))
  assert.equal((out.payload.queryTabAttachments as unknown[]).length, 2)
  assert.equal((out.payload.allTabAttachments as unknown[]).length, 0)
})

test('buildLLMAttachmentPayload prioritises query > skill > all when budgeting', () => {
  const big = ATT('X', 'word '.repeat(200))
  const buckets: BucketedAttachments[] = [
    { bucket: BUCKET_ALL_TAB, items: [{ ...big, title: 'A1' }] },
    { bucket: BUCKET_QUERY_TAB, items: [{ ...big, title: 'Q1' }] },
    { bucket: BUCKET_SKILL_TAB, items: [{ ...big, title: 'S1' }] },
  ]
  const out = buildLLMAttachmentPayload({ buckets, maxTokens: 1000, minTokensPerAttachment: 16 })
  // perBucket order should follow query/skill/all ranking.
  assert.deepEqual(
    out.perBucket.map((b) => b.bucket.kind),
    ['query', 'skill', 'all'],
  )
  // With equal counts, query > skill > all in tokens.
  const [q, s, a] = out.perBucket
  assert.ok(q.tokens >= s.tokens, `query=${q.tokens} skill=${s.tokens}`)
  assert.ok(s.tokens >= a.tokens, `skill=${s.tokens} all=${a.tokens}`)
})

test('buildLLMAttachmentPayload preserves error envelope for failed attachments', () => {
  const failed: ResolvedAttachmentContent = {
    ...ATT('Failed', ''),
    error: { code: 'extractorThrew', message: 'boom' },
  }
  const buckets: BucketedAttachments[] = [{ bucket: BUCKET_QUERY_TAB, items: [failed] }]
  const out = buildLLMAttachmentPayload({ buckets, maxTokens: 100 })
  const list = out.payload.queryTabAttachments as unknown[]
  const first = list[0] as { error?: { code: string } }
  assert.equal(first.error?.code, 'extractorThrew')
})
