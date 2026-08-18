import test from 'node:test'
import assert from 'node:assert/strict'

import {
  IntegrationError,
  clearIntegrations,
  listIntegrations,
  pickIntegration,
  registerIntegration,
  runIntegration,
} from '../../../src/main/lib/content-fetch/integrations/integration-controller.ts'
import '../../../src/main/lib/content-fetch/integrations/index.ts'
import { canHaveCanvasPDF } from '../../../src/main/lib/content-fetch/integrations/canvas-file-url-extractor.ts'
import { __test as docsTest } from '../../../src/main/lib/content-fetch/integrations/google-docs-extractor.ts'
import { __test as sheetsTest } from '../../../src/main/lib/content-fetch/integrations/google-sheets-extractor.ts'
import { __test as slidesTest } from '../../../src/main/lib/content-fetch/integrations/google-slides-extractor.ts'
import { __test as listAccountsTest } from '../../../src/main/lib/content-fetch/integrations/google-account-list-extractor.ts'
import { __test as docsListTest } from '../../../src/main/lib/content-fetch/integrations/google-docs-list-extractor.ts'
import { setGoogleDocsRuntimeOptions } from '../../../src/main/lib/content-fetch/integrations/google-docs-extractor.ts'

test('integration registry exposes the expected integrations', () => {
  const names = listIntegrations().map((i) => i.name).sort()
  for (const expected of [
    'youtube-transcript',
    'youtube-video-details',
    'canvas-file-url',
    'google-docs',
    'google-sheets',
    'google-slides',
    'google-account-list',
    'google-docs-list',
  ]) {
    assert.ok(names.includes(expected), 'missing integration: ' + expected)
  }
})

test('pickIntegration matches by URL', () => {
  assert.equal(
    pickIntegration('https://www.youtube.com/watch?v=abc')?.name,
    'youtube-transcript',
  )
  assert.equal(
    pickIntegration('https://docs.google.com/document/d/abc/edit')?.name,
    'google-docs',
  )
  assert.equal(
    pickIntegration('https://docs.google.com/spreadsheets/d/abc/edit')?.name,
    'google-sheets',
  )
  assert.equal(
    pickIntegration('https://docs.google.com/presentation/d/abc/edit')?.name,
    'google-slides',
  )
  assert.equal(pickIntegration('https://example.com'), undefined)
})

test('canHaveCanvasPDF accepts /files /pages /assignments paths under instructure.com', () => {
  assert.equal(canHaveCanvasPDF('https://canvas.instructure.com/courses/1/files/2'), true)
  assert.equal(canHaveCanvasPDF('https://x.instructure.com/courses/1/pages/intro'), true)
  assert.equal(canHaveCanvasPDF('https://x.instructure.com/courses/1/assignments/3'), true)
  assert.equal(canHaveCanvasPDF('https://example.com/files/1'), false)
  assert.equal(canHaveCanvasPDF('https://x.instructure.com/profile'), false)
})

test('parseDocId extracts the document id', () => {
  assert.equal(
    docsTest.parseDocId('https://docs.google.com/document/d/abc123-_/edit#heading=h.foo'),
    'abc123-_',
  )
})

test('parseSheetId extracts the spreadsheet id', () => {
  assert.equal(
    sheetsTest.parseSheetId('https://docs.google.com/spreadsheets/d/sheet99/edit'),
    'sheet99',
  )
})

test('parsePresentationId extracts the slides id', () => {
  assert.equal(
    slidesTest.parsePresentationId('https://docs.google.com/presentation/d/p77/edit'),
    'p77',
  )
})

test('parseListAccountsBody handles XSSI prefix and nested array shape', () => {
  const fakeBody =
    `)]}'\n` +
    JSON.stringify([
      'meta',
      [
        ['x', 'y', 'Alice', 'alice@example.com', 'extra'],
        ['x', 'y', 'Bob', 'bob@example.com'],
        ['skip', null, 'NoEmail', null],
      ],
    ])
  const out = listAccountsTest.parseListAccountsBody(fakeBody)
  assert.equal(out.accounts.length, 2)
  assert.equal(out.accounts[0].email, 'alice@example.com')
  assert.equal(out.accounts[1].name, 'Bob')
})

test('parseDocsListBody handles items[] and feed.entry shapes', () => {
  const out1 = docsListTest.parseDocsListBody(JSON.stringify({ items: [{ id: 'd1', title: 'Doc 1' }, { id: 'd2', title: 'Doc 2' }] }))
  assert.deepEqual(out1.items, [
    { itemId: 'd1', title: 'Doc 1' },
    { itemId: 'd2', title: 'Doc 2' },
  ])
  const out2 = docsListTest.parseDocsListBody(JSON.stringify({ feed: { entry: [{ id: { $t: 'a' }, title: { $t: 'A' } }] } }))
  assert.deepEqual(out2.items, [{ itemId: 'a', title: 'A' }])
})

test('IntegrationError carries category + context', () => {
  const err = new IntegrationError('NOT_FOUND', 'oops', { what: 'x' })
  assert.equal(err.name, 'IntegrationError')
  assert.equal(err.category, 'NOT_FOUND')
  assert.deepEqual(err.context, { what: 'x' })
})

test('youtube-transcript integration validates response shape and rejects bad input', () => {
  const integration = listIntegrations().find((i) => i.name === 'youtube-transcript')
  const validate = integration?.validate
  assert.ok(validate)
  assert.throws(
    () => validate({ hasTranscript: 'yes' }),
    (err) => err instanceof IntegrationError && err.category === 'VALIDATION',
  )
  assert.throws(
    () => validate({ hasTranscript: true, transcript: 123, languageCode: null }),
    (err) => err instanceof IntegrationError && /transcript must be string/.test(err.message),
  )
  assert.deepEqual(
    validate({ hasTranscript: false, transcript: null, languageCode: null }),
    { hasTranscript: false, transcript: null, languageCode: null },
  )
})

test('runIntegration("youtube-transcript") happy path returns the script result', async () => {
  const expected = {
    hasTranscript: true,
    transcript: '[0:00] Hello\n[0:05] World',
    languageCode: 'en',
  }
  const result = await runIntegration<typeof expected>('youtube-transcript', {
    url: 'https://www.youtube.com/watch?v=abc',
    evaluateInPage: async <T>() => expected as T,
    fetchWithSession: globalThis.fetch,
  })
  assert.deepEqual(result, expected)
})

test('runIntegration surfaces VALIDATION errors via IntegrationError', async () => {
  await assert.rejects(
    runIntegration('youtube-transcript', {
      url: 'https://www.youtube.com/watch?v=abc',
      evaluateInPage: async () => {
        throw new Error('VALIDATION:Not on YouTube watch page')
      },
      fetchWithSession: globalThis.fetch,
    }),
    (err) => err instanceof IntegrationError && err.category === 'VALIDATION',
  )
})

test('google-docs integration prefers mobilebasic, falls back to export when empty', async () => {
  setGoogleDocsRuntimeOptions({ useMobileBasic: true })
  const calls: string[] = []
  const fetchMock = (async (url: string) => {
    calls.push(url)
    if (/mobilebasic$/.test(url)) {
      return new Response('', { status: 200 })
    }
    if (/format=md/.test(url)) {
      return new Response('# Hello\nbody', { status: 200 })
    }
    return new Response('', { status: 404 })
  }) as unknown as typeof fetch
  const out = await runIntegration<{ body: string; variant: string; docId: string }>('google-docs', {
    url: 'https://docs.google.com/document/d/doc1/edit',
    evaluateInPage: async <T>() => '' as T,
    fetchWithSession: fetchMock,
  })
  assert.equal(out.docId, 'doc1')
  assert.equal(out.variant, 'export-md')
  assert.match(out.body, /# Hello/)
  assert.equal(calls.length, 2)
  assert.match(calls[0], /\/mobilebasic$/)
  assert.match(calls[1], /format=md/)
})

test('google-docs integration uses mobilebasic when it returns content', async () => {
  setGoogleDocsRuntimeOptions({ useMobileBasic: true })
  const calls: string[] = []
  const fetchMock = (async (url: string) => {
    calls.push(url)
    if (/mobilebasic$/.test(url)) {
      return new Response('<html><body><h1>Hi</h1></body></html>', { status: 200 })
    }
    return new Response('should not reach', { status: 500 })
  }) as unknown as typeof fetch
  const out = await runIntegration<{ body: string; variant: string }>('google-docs', {
    url: 'https://docs.google.com/document/d/doc1/edit',
    evaluateInPage: async <T>() => '' as T,
    fetchWithSession: fetchMock,
  })
  assert.equal(out.variant, 'mobilebasic')
  assert.equal(calls.length, 1)
})

test('google-docs integration falls back to export when mobilebasic disabled', async () => {
  setGoogleDocsRuntimeOptions({ useMobileBasic: false })
  const calls: string[] = []
  const fetchMock = (async (url: string) => {
    calls.push(url)
    if (/format=md/.test(url)) return new Response('# Doc', { status: 200 })
    return new Response('', { status: 500 })
  }) as unknown as typeof fetch
  const out = await runIntegration<{ variant: string }>('google-docs', {
    url: 'https://docs.google.com/document/d/doc1/edit',
    evaluateInPage: async <T>() => '' as T,
    fetchWithSession: fetchMock,
  })
  assert.equal(out.variant, 'export-md')
  assert.equal(calls.length, 1)
  setGoogleDocsRuntimeOptions({ useMobileBasic: true })
})

test('google-slides integration hits htmlpresent endpoint', async () => {
  let capturedURL = ''
  const fetchMock = (async (url: string) => {
    capturedURL = url
    return new Response('<html><body><h1>Slide 1</h1></body></html>', { status: 200 })
  }) as unknown as typeof fetch
  const out = await runIntegration<{ presentationId: string; html: string }>('google-slides', {
    url: 'https://docs.google.com/presentation/d/p99/edit',
    evaluateInPage: async <T>() => '' as T,
    fetchWithSession: fetchMock,
  })
  assert.match(capturedURL, /\/htmlpresent$/)
  assert.equal(out.presentationId, 'p99')
  assert.match(out.html, /Slide 1/)
})

test('readStoredZip extracts named entries from a synthetic store-only zip', () => {
  const data = makeStoredZip([
    { name: 'Sheet1.html', body: '<html><body>S1</body></html>' },
    { name: 'Sheet2.html', body: '<html><body>S2</body></html>' },
  ])
  const entries = sheetsTest.readStoredZip(data)
  assert.equal(entries.length, 2)
  assert.equal(entries[0].name, 'Sheet1.html')
  assert.match(new TextDecoder().decode(entries[0].data), /S1/)
})

function makeStoredZip(entries: { name: string; body: string }[]): Uint8Array {
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name)
    const data = enc.encode(entry.body)
    const lfh = new Uint8Array(30 + nameBytes.length)
    const view = new DataView(lfh.buffer)
    view.setUint32(0, 0x04034b50, true)
    view.setUint16(4, 20, true)
    view.setUint16(6, 0, true)
    view.setUint16(8, 0, true) // method = store
    view.setUint16(10, 0, true) // mod time
    view.setUint16(12, 0, true) // mod date
    view.setUint32(14, 0, true) // crc32 (ignored by reader)
    view.setUint32(18, data.length, true)
    view.setUint32(22, data.length, true)
    view.setUint16(26, nameBytes.length, true)
    view.setUint16(28, 0, true) // extra field length
    lfh.set(nameBytes, 30)
    chunks.push(lfh, data)
  }
  // Central directory + end-of-central-directory not needed by store reader.
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0)
  const out = new Uint8Array(totalLen)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }
  return out
}

test('clearIntegrations + registerIntegration round-trip works (test isolation primitive)', () => {
  const before = listIntegrations().map((i) => i.name)
  clearIntegrations()
  assert.equal(listIntegrations().length, 0)
  registerIntegration({ name: 'noop', version: 1, match: () => undefined, async run() { return {} } })
  assert.equal(listIntegrations().length, 1)
  // Restore the real ones for downstream tests in the same process.
  clearIntegrations()
  for (const name of before) {
    // re-register a stub so list lookups in any later test still see the names.
    registerIntegration({ name, version: 1, match: () => undefined, async run() { return {} } })
  }
})
