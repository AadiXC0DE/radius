import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, VirtualConsole } from 'jsdom'
// The transcript resolves React from packages/chat-ui. Import the same copies
// here (radius pins a different 19.2.x) so hooks see a single dispatcher.
import React, { act } from '../../../packages/chat-ui/node_modules/react/index.js'
import { createRoot } from '../../../packages/chat-ui/node_modules/react-dom/client.js'

import type { AgentEventItem, AgentRunEntry } from '@inspector/chat-core'

// End-to-end cost contract for the virtualized transcript during streaming.
//
// The measured-height virtualizer rebuilds its row model whenever the turn
// groups change, and a live turn changes them on every coalesced commit. The
// deterministic layout compiler must therefore be (near) free for the turns a
// commit did not touch. This test renders the real transcript under jsdom and
// counts text-wrapping work through `Intl.Segmenter#segment`, which every
// wrapped-line computation performs regardless of font or measurer caches, so
// the signal is independent of jsdom's missing canvas and of timing.

const quietConsole = new VirtualConsole()
quietConsole.on('jsdomError', () => {})
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  // A real origin keeps jsdom's Storage from throwing for opaque origins.
  url: 'http://localhost/',
  pretendToBeVisual: true,
  virtualConsole: quietConsole,
})
const jsdomWindow = dom.window as unknown as Record<string, unknown>
const globals = globalThis as Record<string, unknown>
for (const key of [
  'document', 'navigator', 'location', 'history',
  'HTMLElement', 'HTMLDivElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLButtonElement',
  'HTMLAnchorElement', 'HTMLImageElement', 'SVGElement', 'Element', 'Node', 'Text', 'DocumentFragment',
  'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'FocusEvent', 'UIEvent', 'InputEvent',
  'MutationObserver', 'DOMRect', 'CSS', 'requestAnimationFrame', 'cancelAnimationFrame',
]) {
  if (!(key in jsdomWindow)) continue
  // Node 22 exposes some of these (navigator, localStorage) as getter-only globals.
  Object.defineProperty(globals, key, { configurable: true, writable: true, value: jsdomWindow[key] })
}
Object.defineProperty(globals, 'window', { configurable: true, writable: true, value: dom.window })
let segmentCalls = 0
const originalSegment = Intl.Segmenter.prototype.segment
Intl.Segmenter.prototype.segment = function countingSegment(this: Intl.Segmenter, input: string) {
  segmentCalls += 1
  return originalSegment.call(this, input)
}
Object.defineProperty(globals, 'getComputedStyle', {
  configurable: true,
  writable: true,
  value: dom.window.getComputedStyle.bind(dom.window),
})
class NoopIntersectionObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return []
  }
}
globals.IntersectionObserver = NoopIntersectionObserver
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const WORDS = 'the quick brown fox jumps over a lazy dog while the renderer virtualizes chat transcripts and measures prefix sums'.split(' ')

function prose(wordCount: number, seed: number): string {
  const out: string[] = []
  for (let index = 0; index < wordCount; index += 1) {
    out.push(WORDS[(index * 7 + seed) % WORDS.length] + (index % 13 === 0 ? `${seed}${index}` : ''))
  }
  return out.join(' ')
}

function reply(seed: number): string {
  return [
    `### Result ${seed}`,
    '',
    prose(70, seed),
    '',
    `- ${prose(10, seed + 1)}`,
    `- ${prose(12, seed + 2)}`,
    '',
    '```ts',
    ...Array.from({ length: 8 }, (_, line) => `const value${line} = compute(${line}, "${seed}")`),
    '```',
    '',
    `${prose(60, seed + 3)} with \`inline.code()\`.`,
  ].join('\n')
}

function userEntry(turnIndex: number) {
  return {
    key: `user-${turnIndex}`,
    turnIndex,
    messageIndex: turnIndex,
    text: `Prompt ${turnIndex}: ${prose(24, turnIndex)}`,
    sentAt: Date.UTC(2026, 8, 1, 12, turnIndex),
  }
}

function historicalRun(turnIndex: number): AgentRunEntry {
  const runId = `run-${turnIndex}`
  return {
    key: runId,
    runId,
    turnIndex,
    items: [
      { kind: 'tool', key: `${runId}-tool`, runId, callId: `${runId}-call`, label: 'Reading files', toolName: 'read', status: 'completed' },
      { kind: 'assistant', key: `${runId}-assistant`, runId, segmentId: `${runId}-segment`, text: reply(turnIndex), isFinal: true },
    ],
  } as AgentRunEntry
}

function liveRun(turnIndex: number, streamedText: string): AgentRunEntry {
  const runId = `run-${turnIndex}`
  return {
    key: runId,
    runId,
    turnIndex,
    items: [
      { kind: 'assistant', key: `${runId}-assistant`, runId, segmentId: `${runId}-segment`, text: streamedText, isFinal: false },
    ],
  } as AgentRunEntry
}

/** What the surface runtime publishes per commit: every run is a fresh object. */
function republish(runs: readonly AgentRunEntry[]): AgentRunEntry[] {
  return runs.map((run) => ({ ...run, items: run.items.map((item) => ({ ...item })) }))
}

test('a streaming commit does not re-run deterministic layout for untouched turns', async () => {
  const { ChatScrollableTranscript } = await import('../../../packages/chat-ui/src/shells/ChatScrollableTranscript.tsx')
  const historicalTurnCount = 20
  const liveTurnIndex = historicalTurnCount
  const userEntries = Array.from({ length: historicalTurnCount + 1 }, (_, turnIndex) => userEntry(turnIndex))
  const historicalRuns = Array.from({ length: historicalTurnCount }, (_, turnIndex) => historicalRun(turnIndex))

  const container = dom.window.document.getElementById('root') as HTMLElement
  const root = createRoot(container)
  const render = async (runs: AgentRunEntry[]) => {
    await act(async () => {
      root.render(React.createElement(ChatScrollableTranscript, {
        userMessageEntries: userEntries,
        agentRunEntries: runs,
        renderUserMessage: (entry: { text: string }) => React.createElement('div', null, entry.text),
        renderAgentItem: (item: AgentEventItem) => (
          item.kind === 'assistant' ? React.createElement('p', null, item.text) : null
        ),
        visualStyle: 'inline-start',
        suppressEmptyState: true,
        isStreaming: true,
        virtualizeTurnGroups: {},
      }))
    })
    await act(async () => {})
  }

  try {
    // Self-check: wrapping work must be observable through the counter.
    const beforeSelfCheck = segmentCalls
    Array.from(new Intl.Segmenter(undefined, { granularity: 'word' }).segment('self check'))
    assert.equal(segmentCalls - beforeSelfCheck, 1, 'the Intl.Segmenter counter is live after importing the transcript')

    let streamed = 'Working on it'
    const initialRuns = [...historicalRuns, liveRun(liveTurnIndex, streamed)]
    const beforeInitialRender = segmentCalls
    await render(initialRuns)
    const initialRenderWrapCalls = segmentCalls - beforeInitialRender
    assert.ok(
      container.querySelector('[data-chat-virtual-row="true"]'),
      'the transcript rendered virtual rows',
    )
    assert.ok(initialRenderWrapCalls > historicalTurnCount, `the initial render laid out every turn (${initialRenderWrapCalls} wrap calls)`)

    // Same props again: nothing to lay out.
    const beforeIdenticalRender = segmentCalls
    await render(initialRuns)
    const identicalRenderWrapCalls = segmentCalls - beforeIdenticalRender

    // One coalesced streaming commit: the live turn grew, every other run is
    // republished with identical content and a fresh identity.
    streamed += ' and a few more streamed tokens arrive'
    const commitRuns = [...republish(historicalRuns), liveRun(liveTurnIndex, streamed)]
    const beforeStreamingCommit = segmentCalls
    await render(commitRuns)
    const streamingCommitWrapCalls = segmentCalls - beforeStreamingCommit

    // Only the live turn's text changed, so only its (single-paragraph) reply
    // may be wrapped again. Every historical turn and user bubble must come
    // from a cache that survives fresh object identities.
    const liveTurnBudget = 12
    assert.ok(
      streamingCommitWrapCalls <= liveTurnBudget,
      `a single streaming commit wrapped text ${streamingCommitWrapCalls} times across ${historicalTurnCount} unchanged turns `
        + `(initial render: ${initialRenderWrapCalls}; identical re-render: ${identicalRenderWrapCalls}); deterministic layout must be `
        + 'skipped for turns that already have a measured height or an identity-independent cached plan',
    )
  } finally {
    await act(async () => {
      root.unmount()
    })
  }
})
