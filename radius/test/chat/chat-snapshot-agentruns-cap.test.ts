import assert from 'node:assert/strict'
import test from 'node:test'

import type { AgentRunEntry } from '@inspector/chat-core'
import { capAgentRunsForSnapshot } from '../../src/shared/internal-pages/chat-snapshot-agentruns-cap.ts'

const CAP = 10
const BIG = 'x'.repeat(100)
const cap = (runs: unknown) => capAgentRunsForSnapshot(runs as AgentRunEntry[], CAP)
const run = (items: unknown[]) => ({ runId: 'r0', key: 'k0', turnIndex: 0, items }) as unknown as AgentRunEntry
const isTruncated = (v: unknown) => typeof v === 'string' && v.length < BIG.length && v.includes('truncated')

const bigTool = () => ({
  kind: 'tool',
  key: 'tc',
  runId: 'r0',
  callId: 'c',
  label: 'Read',
  status: 'completed',
  payload: { args: { content: BIG, path: 'short' }, result: { success: BIG } },
  streamingContent: BIG,
  thinkingHistory: BIG,
  activityHistory: [BIG],
  contentHistory: [{ type: 'text', content: BIG }],
})

test('assistant top-level text is NEVER truncated', () => {
  const out = cap([run([{ kind: 'assistant', key: 'a', runId: 'r0', segmentId: 's', text: BIG, isFinal: true }])])
  assert.equal((out[0].items[0] as { text: string }).text, BIG)
})

test('thinking text is preserved; nested tool children are capped', () => {
  const out = cap([
    run([{ kind: 'thinking', key: 't', runId: 'r0', text: BIG, isComplete: true, children: [bigTool()] }]),
  ])
  const item = out[0].items[0] as { text: string; children: any[] }
  assert.equal(item.text, BIG, 'thinking prose untouched')
  assert.ok(isTruncated(item.children[0].payload.result.success), 'child tool result capped')
})

test('all heavy tool fields are capped', () => {
  const t = cap([run([bigTool()])])[0].items[0] as any
  assert.ok(isTruncated(t.payload.result.success), 'result')
  assert.ok(isTruncated(t.payload.args.content), 'args.content')
  assert.equal(t.payload.args.path, 'short', 'short arg untouched')
  assert.ok(isTruncated(t.streamingContent), 'streamingContent')
  assert.ok(isTruncated(t.thinkingHistory), 'thinkingHistory')
  assert.ok(isTruncated(t.activityHistory[0]), 'activityHistory')
  assert.ok(isTruncated(t.contentHistory[0].content), 'contentHistory')
  assert.ok(t.payload.result.success.startsWith('x'.repeat(CAP)), 'keeps a CAP-length prefix')
})

test('nested tools inside explore are capped', () => {
  const out = cap([run([{ kind: 'explore', key: 'e', runId: 'r0', optimisticActive: false, items: [bigTool()] }])])
  assert.ok(isTruncated((out[0].items[0] as any).items[0].payload.result.success))
})

test('interleaved-explore: thinking-segment text preserved, tool capped', () => {
  const out = cap([
    run([
      {
        kind: 'interleaved-explore',
        key: 'i',
        runId: 'r0',
        isActive: false,
        items: [{ kind: 'thinking-segment', key: 'ts', text: BIG }, bigTool()],
      },
    ]),
  ])
  const items = (out[0].items[0] as any).items
  assert.equal(items[0].text, BIG, 'thinking-segment prose untouched')
  assert.ok(isTruncated(items[1].payload.result.success), 'tool capped')
})

test('does not mutate the caller’s objects (live store keeps full content)', () => {
  const original = bigTool()
  cap([run([original])])
  assert.equal((original.payload.result as { success: string }).success, BIG)
  assert.equal(original.streamingContent, BIG)
  assert.equal(original.contentHistory[0].content, BIG)
})

test('content under the cap is passed through unchanged', () => {
  const small = { kind: 'tool', key: 'tc', runId: 'r0', callId: 'c', label: 'Read', status: 'completed', payload: { result: { success: 'tiny' } } }
  const out = cap([run([small])])
  assert.equal((out[0].items[0] as any).payload.result.success, 'tiny')
})

test('empty runs pass through', () => {
  assert.deepEqual(cap([]), [])
})
