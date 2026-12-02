import assert from 'node:assert/strict'
import test from 'node:test'
import { PreviewResumeGate, type PreviewResumeIdentity } from '../../src/renderer/features/browser-harness/preview-resume-gate'
import { waitForPreviewResume } from '../../src/main/features/browser-harness/preview/preview-resume-waiter'
import type { BrowserHarnessPreviewResumeRequest, BrowserHarnessPreviewResumeResponse } from '../../src/shared/browser-harness/preview-contracts'

const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
function harness() {
  let identity: PreviewResumeIdentity | null = { conversationId: 'chat', requestId: 'r', turnId: 't', targets: [7] }
  const requests: Array<{ request: BrowserHarnessPreviewResumeRequest; resolve: (value: BrowserHarnessPreviewResumeResponse | null) => void }> = []
  const applied: BrowserHarnessPreviewResumeResponse[] = [], blocked: boolean[] = []
  const gate = new PreviewResumeGate({ read: () => identity, query: request => new Promise(resolve => requests.push({ request, resolve })),
    apply: (_identity, response) => applied.push(response), changed: value => blocked.push(value), retryMs: 5 })
  const reply = (index: number, visible: boolean | null = false, revision: string | null = 'shell:1:3') => {
    const pending = requests[index]!
    pending.resolve({ epoch: pending.request.epoch, revision, targets: [{ targetWebContentsId: 7, targetVisible: visible }] })
  }
  return { gate, requests, applied, blocked, reply, end: () => { identity = null },
    change: (values: Partial<PreviewResumeIdentity>) => { identity = { ...identity!, ...values } } }
}

test('hidden frames stay suppressed and issue no query until document resumes', async () => {
  const h = harness(); h.gate.setVisible(false); h.gate.identityChanged()
  assert.equal(h.requests.length, 0); assert.equal(h.gate.blocked, true)
  h.gate.setVisible(true); assert.equal(h.requests.length, 1)
  h.reply(0, false); await settle()
  assert.equal(h.gate.blocked, false); assert.equal(h.applied[0]?.targets[0]?.targetVisible, false)
})

test('resumed adjacent target stays hidden from its fresh authoritative answer', async () => {
  const h = harness(); h.gate.setVisible(true); h.reply(0, true); await settle()
  assert.equal(h.gate.blocked, false); assert.equal(h.applied[0]?.targets[0]?.targetVisible, true)
})

test('unknown geometry and missing revisions never authorize offscreen', async () => {
  for (const [visible, revision] of [[null, 'revision'], [false, null]] as const) {
    const h = harness(); h.gate.setVisible(true); h.reply(0, visible, revision); await settle()
    assert.equal(h.gate.blocked, true); assert.equal(h.applied.length, 0)
    h.gate.dispose()
  }
})

test('hide/resume epoch rejects an old reply even with the same turn and target', async () => {
  const h = harness(); h.gate.setVisible(true); h.gate.setVisible(false); h.gate.setVisible(true)
  h.reply(0); await settle(); assert.equal(h.gate.blocked, true)
  h.reply(1); await settle(); assert.equal(h.gate.blocked, false)
})

test('route/turn changes reject outstanding answers', async () => {
  for (const change of [{ conversationId: 'other' }, { turnId: 'next' }]) {
    const h = harness(); h.gate.setVisible(true); h.change(change); h.reply(0); await settle()
    assert.equal(h.gate.blocked, true); assert.equal(h.applied.length, 0)
    h.gate.refresh(); h.reply(1); await settle(); assert.equal(h.gate.blocked, false)
  }
})

test('continuous screenshot frames do not restart or starve the pending query', async () => {
  const h = harness(); h.gate.setVisible(true)
  for (let i = 0; i < 100; i++) h.gate.identityChanged()
  assert.equal(h.requests.length, 1)
  h.reply(0, false); await settle(); assert.equal(h.gate.blocked, false)
  for (let i = 0; i < 100; i++) h.gate.identityChanged()
  assert.equal(h.requests.length, 1)
})

test('unknown answer rechecks and recovers without another frame or visibility event', async () => {
  const h = harness(); h.gate.setVisible(true); h.reply(0, null, null); await settle()
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(h.requests.length, 2); h.reply(1, false); await settle()
  assert.equal(h.gate.blocked, false); h.gate.dispose()
})

test('denied or destroyed target scope stays closed without retrying a dead turn', async () => {
  const h = harness(); h.gate.setVisible(true); h.requests[0]!.resolve(null); await settle()
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(h.requests.length, 1); assert.equal(h.gate.blocked, true); h.gate.dispose()
})

test('ending the turn, hiding, or disposing cancels a queued unknown retry', async () => {
  for (const action of ['end', 'hide', 'dispose']) {
    const h = harness(); h.gate.setVisible(true); h.reply(0, null, null); await settle()
    if (action === 'end') { h.end(); h.gate.identityChanged() }
    else if (action === 'hide') h.gate.setVisible(false)
    else h.gate.dispose()
    await new Promise(resolve => setTimeout(resolve, 15))
    assert.equal(h.requests.length, 1); assert.equal(h.gate.blocked, true); h.gate.dispose()
  }
})

test('a reply delivered while hidden or disposed cannot reopen the DOM shield', async () => {
  for (const dispose of [false, true]) {
    const h = harness(); h.gate.setVisible(true)
    if (dispose) h.gate.dispose(); else h.gate.setVisible(false)
    h.reply(0); await settle(); assert.equal(h.gate.blocked, true); assert.equal(h.applied.length, 0)
  }
})

test('native resume waits for authoritative presentation, not a delay or unknown=false', async () => {
  let callback = () => {}, released = 0
  let snapshot: Omit<BrowserHarnessPreviewResumeResponse, 'epoch'> | null = null
  const answer = waitForPreviewResume(() => snapshot, changed => { callback = changed; return () => { released++ } }, 4, [7])
  snapshot = { revision: 'r1', targets: [{ targetWebContentsId: 7, targetVisible: null }] }; callback()
  assert.equal(released, 0)
  snapshot = { revision: 'r2', targets: [{ targetWebContentsId: 7, targetVisible: false }] }; callback()
  assert.deepEqual(await answer, { ...snapshot, epoch: 4 }); assert.equal(released, 1)
})

test('synchronously delivered presentation cleans up the late-returned subscription', async () => {
  let released = 0
  const answer = await waitForPreviewResume(() => ({ revision: 'r', targets: [{ targetWebContentsId: 7, targetVisible: true }] }),
    changed => { changed(); return () => { released++ } }, 2, [7])
  assert.equal(answer.targets[0]?.targetVisible, true); assert.equal(released, 1)
})

test('native timeout returns unknown and releases the subscription', async () => {
  let released = 0
  const keepAlive = setTimeout(() => {}, 100)
  try {
    const answer = await waitForPreviewResume(() => null, () => () => { released++ }, 3, [7], 5)
    assert.equal(answer.revision, null); assert.equal(answer.targets[0]?.targetVisible, null); assert.equal(released, 1)
  } finally { clearTimeout(keepAlive) }
})
