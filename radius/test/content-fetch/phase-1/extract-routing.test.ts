import assert from 'node:assert/strict'
import test from 'node:test'

import { requestFromOwningWindow } from '../../../src/main/lib/content-fetch/extract-routing.ts'
import type { ExtractRequest, ExtractResponse } from '../../../src/shared/content-fetch/tab-attachment-contracts.ts'

const REQUEST: ExtractRequest = { requestId: 'r1', tabId: 'tab:7', mode: 'markdown' }

function ok(): ExtractResponse {
  return {
    ok: true,
    requestId: 'r1',
    tabId: 'tab:7',
    url: 'https://x/',
    title: 'T',
    payload: 'text',
    payloadKind: 'markdown',
    payloadBytes: 4,
    conversionStrategy: 'convertHTMLToMarkdown',
    linkStyle: 'inline',
    durationMs: 1,
  }
}

function failure(code: string): ExtractResponse {
  return { ok: false, requestId: 'r1', tabId: 'tab:7', code, message: code }
}

test('a read is answered by the window that has the tab, not only the focused one', async () => {
  const asked: string[] = []
  const response = await requestFromOwningWindow(['focused', 'background', 'third'], REQUEST, async (shell) => {
    asked.push(shell)
    return shell === 'background' ? ok() : failure('tabClosedDuringFetch')
  })

  assert.equal(response.ok, true)
  assert.deepEqual(asked, ['focused', 'background'])
})

test('a failure other than a missing tab is final', async () => {
  const asked: string[] = []
  const response = await requestFromOwningWindow(['focused', 'background'], REQUEST, async (shell) => {
    asked.push(shell)
    return failure('extractorTimeout')
  })

  assert.equal(response.ok, false)
  if (response.ok) return
  assert.equal(response.code, 'extractorTimeout')
  assert.deepEqual(asked, ['focused'])
})

test('a tab no window has is reported as closed', async () => {
  const none = await requestFromOwningWindow([], REQUEST, async () => ok())
  assert.equal(none.ok, false)
  if (!none.ok) assert.equal(none.code, 'tabClosedDuringFetch')

  const nowhere = await requestFromOwningWindow(['a', 'b'], REQUEST, async () => failure('tabClosedDuringFetch'))
  assert.equal(nowhere.ok, false)
  if (!nowhere.ok) assert.equal(nowhere.code, 'tabClosedDuringFetch')
})
