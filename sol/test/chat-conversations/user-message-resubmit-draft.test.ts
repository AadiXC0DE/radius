import assert from 'node:assert/strict'
import test from 'node:test'

const resubmitDraftModule = await import('../../../packages/chat-ui/src/UserMessage/resubmitDraft.js') as {
  readResubmitDraft?: typeof import('../../../packages/chat-ui/src/UserMessage/resubmitDraft.ts')['readResubmitDraft']
  default?: {
    readResubmitDraft?: typeof import('../../../packages/chat-ui/src/UserMessage/resubmitDraft.ts')['readResubmitDraft']
  }
}
const readResubmitDraft = resubmitDraftModule.readResubmitDraft
  ?? resubmitDraftModule.default?.readResubmitDraft

assert.equal(typeof readResubmitDraft, 'function')
const readDraft = readResubmitDraft as NonNullable<typeof readResubmitDraft>

test('resubmit draft reads the live editor value instead of stale React state', () => {
  const draft = readDraft({
    getText: () => 'edited message',
    getHTML: () => '<p>edited message</p>',
  }, {
    text: 'original message',
    html: '<p>original message</p>',
  })

  assert.deepEqual(draft, {
    text: 'edited message',
    html: '<p>edited message</p>',
  })
})

test('resubmit draft falls back to state when no editor is mounted', () => {
  const draft = readDraft(null, {
    text: 'state message',
    html: '<p>state message</p>',
  })

  assert.deepEqual(draft, {
    text: 'state message',
    html: '<p>state message</p>',
  })
})
