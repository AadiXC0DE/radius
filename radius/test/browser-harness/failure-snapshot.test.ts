import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { isBrowserRunActionTraceMode } from '../../src/main/features/browser-harness/user-runtime/action-trace.ts'
import {
  captureFailureSnapshot,
  resolveFailureSnapshotDir,
  resolveFailureSnapshotMaxBytes,
} from '../../src/main/features/browser-harness/user-runtime/failure-snapshot.ts'

function fakeWc(url: string, title = 'Title', destroyed = false) {
  return { getURL: () => url, getTitle: () => title, isDestroyed: () => destroyed }
}

const PAGE_STATE = {
  url: 'https://shop.example/cart',
  title: 'Cart',
  viewport: { innerWidth: 1280, innerHeight: 800, dpr: 2 },
  scroll: { x: 0, y: 320 },
  focused: { tag: 'input', id: 'q', name: 'q', ariaLabel: '', role: '' },
}

function fakeSend(options: { mhtml?: string; delayMs?: number; failMhtml?: boolean } = {}) {
  const calls: string[] = []
  const send = async (method: string) => {
    calls.push(method)
    if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs))
    if (method === 'Runtime.evaluate') return { result: { value: PAGE_STATE } }
    if (method === 'Page.captureSnapshot') {
      if (options.failMhtml) throw new Error('Page.captureSnapshot failed')
      return { data: options.mhtml ?? 'From: <Saved by Blink>\nMIME-Version: 1.0\n\n<html></html>' }
    }
    throw new Error(`unexpected ${method}`)
  }
  return { send, calls }
}

async function withDir(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'failure-snapshot-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('full is a recognised action-trace mode', () => {
  assert.equal(isBrowserRunActionTraceMode('full'), true)
  assert.equal(isBrowserRunActionTraceMode('metadata'), true)
  assert.equal(isBrowserRunActionTraceMode('verbose'), false)
})

test('snapshot dir and byte cap come from the environment with sane defaults', () => {
  const savedDir = process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_DIR
  const savedMax = process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_MAX_BYTES
  try {
    delete process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_DIR
    delete process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_MAX_BYTES
    assert.equal(resolveFailureSnapshotDir('/tmp/ud'), join('/tmp/ud', 'browser-harness', 'failure-snapshots'))
    assert.equal(resolveFailureSnapshotMaxBytes(), 15 * 1024 * 1024)
    process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_DIR = '/tmp/explicit'
    process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_MAX_BYTES = '1024'
    assert.equal(resolveFailureSnapshotDir('/tmp/ud'), '/tmp/explicit')
    assert.equal(resolveFailureSnapshotMaxBytes(), 1024)
  } finally {
    if (savedDir === undefined) delete process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_DIR
    else process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_DIR = savedDir
    if (savedMax === undefined) delete process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_MAX_BYTES
    else process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_MAX_BYTES = savedMax
  }
})

test('captures MHTML plus page state and appends one index line', async () => {
  await withDir(async (dir) => {
    const { send, calls } = fakeSend()
    const record = await captureFailureSnapshot(fakeWc('https://shop.example/cart', 'Cart'), {
      method: 'browser_run',
      reason: 'locator',
      error: 'locator.click could not resolve a matching element.',
      conversationId: 'agent-harness-live-omw-1',
      turnId: 'turn-1',
      actionTrace: [{ action: 'CLICK', ok: false }],
    }, dir, { send, now: () => 1_700_000_000_000 })
    assert.ok(record)
    assert.deepEqual(calls, ['Runtime.evaluate', 'Page.captureSnapshot'])
    assert.equal(record?.reason, 'locator')
    assert.equal(record?.conversationId, 'agent-harness-live-omw-1')
    assert.deepEqual(record?.viewport, PAGE_STATE.viewport)
    assert.deepEqual(record?.scroll, PAGE_STATE.scroll)
    assert.equal(record?.focused?.id, 'q')
    assert.ok(record?.mhtml?.endsWith('-browser-run.mhtml'))
    assert.ok((await stat(record!.mhtml!)).size > 0)
    assert.equal(record?.truncated, false)
    const index = (await readFile(join(dir, 'index.jsonl'), 'utf8')).trim().split('\n')
    assert.equal(index.length, 1)
    const line = JSON.parse(index[0])
    assert.equal(line.mhtml, record?.mhtml)
    assert.deepEqual(line.actionTrace, [{ action: 'CLICK', ok: false }])
  })
})

test('never snapshots the chat surface or a destroyed target', async () => {
  await withDir(async (dir) => {
    const { send, calls } = fakeSend()
    assert.equal(await captureFailureSnapshot(fakeWc('radius://chat/?id=abc'), { method: 'browser_run', reason: 'cell-error', error: 'x' }, dir, { send }), null)
    assert.equal(await captureFailureSnapshot(fakeWc('https://example.com/', 'T', true), { method: 'browser_run', reason: 'cell-error', error: 'x' }, dir, { send }), null)
    assert.deepEqual(calls, [])
    await assert.rejects(stat(join(dir, 'index.jsonl')))
  })
})

test('a page that will not answer is bounded by the snapshot timeout', async () => {
  await withDir(async (dir) => {
    const { send } = fakeSend({ delayMs: 500 })
    const started = Date.now()
    const record = await captureFailureSnapshot(fakeWc('https://blocked.example/'), { method: 'browser_run', reason: 'cell-timeout', error: 'browser_run timed out after 10000ms.' }, dir, { send, timeoutMs: 100 })
    assert.ok(Date.now() - started < 450, 'must not wait for the blocked page')
    assert.equal(record?.mhtml, null)
    assert.match(String(record?.captureError), /timed out after 100ms/)
    // The metadata-only record is still indexed so the failure is on record.
    const index = (await readFile(join(dir, 'index.jsonl'), 'utf8')).trim().split('\n')
    assert.equal(index.length, 1)
  })
})

test('a capture that answers after the timeout leaves no unindexed MHTML behind', async () => {
  await withDir(async (dir) => {
    const { send } = fakeSend({ delayMs: 150 })
    const record = await captureFailureSnapshot(fakeWc('https://slow.example/'), { method: 'browser_run', reason: 'cell-timeout', error: 'x' }, dir, { send, timeoutMs: 50 })
    assert.equal(record?.mhtml, null)
    // Let the slow CDP answer arrive after the race was lost.
    await new Promise((resolve) => setTimeout(resolve, 400))
    const files = (await readdir(dir)).filter((name) => name.endsWith('.mhtml'))
    assert.deepEqual(files, [], 'the late capture must not write an MHTML file the index does not know about')
  })
})

test('over-cap MHTML is dropped in favour of a visible-DOM summary', async () => {
  await withDir(async (dir) => {
    const { send } = fakeSend({ mhtml: 'x'.repeat(2_000) })
    const record = await captureFailureSnapshot(fakeWc('https://heavy.example/'), { method: 'browser_run', reason: 'locator', error: 'e' }, dir, {
      send,
      maxBytes: 1_000,
      getVisibleDom: async (maxChars) => ({ text: 'summary', maxChars }),
    })
    assert.equal(record?.mhtml, null)
    assert.equal(record?.truncated, true)
    assert.equal(record?.bytes, 2_000)
    assert.deepEqual(record?.visibleDom, { text: 'summary', maxChars: 20_000 })
  })
})

test('a CDP capture failure is recorded, not thrown', async () => {
  await withDir(async (dir) => {
    const { send } = fakeSend({ failMhtml: true })
    const record = await captureFailureSnapshot(fakeWc('https://example.com/'), { method: 'browser_claim_tab', reason: 'rpc-error', error: 'claim failed' }, dir, { send })
    assert.equal(record?.mhtml, null)
    assert.match(String(record?.captureError), /mhtml: Page.captureSnapshot failed/)
    assert.equal(record?.url, PAGE_STATE.url)
  })
})
