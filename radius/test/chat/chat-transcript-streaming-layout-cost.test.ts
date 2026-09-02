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

test('a fresh synchronous row measurement survives the identity change that produced it', async () => {
  const { ChatScrollableTranscript } = await import('../../../packages/chat-ui/src/shells/ChatScrollableTranscript.tsx')
  // Drive the row measurement box through offsetHeight, the way a browser
  // reports the replacement subtree's real height in the row's layout effect.
  const measuredHeightByRowKey = new Map<string, number>()
  const originalOffsetHeight = Object.getOwnPropertyDescriptor(dom.window.HTMLElement.prototype, 'offsetHeight')
  Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.dataset.chatVirtualRowMeasurement !== 'true') return 0
      const rowKey = this.parentElement?.dataset.chatVirtualRowKey ?? ''
      return measuredHeightByRowKey.get(rowKey) ?? 0
    },
  })

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const userEntries = Array.from({ length: 4 }, (_, turnIndex) => userEntry(turnIndex))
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
        virtualizeTurnGroups: {},
      }))
    })
    await act(async () => {})
  }
  const rowHeight = () => container.querySelector<HTMLElement>('[data-chat-virtual-row-key="user-0"]')?.style.height

  try {
    for (const entry of userEntries) measuredHeightByRowKey.set(entry.key, 1234)
    await render(Array.from({ length: 4 }, (_, turnIndex) => historicalRun(turnIndex)))
    assert.equal(rowHeight(), '1234px', 'the initial synchronous measurement is committed to the row reservation')

    // The row's content is replaced (a flat historical row becomes rich):
    // its measurement identity changes and the replacement measures taller.
    measuredHeightByRowKey.set('user-0', 2345)
    const replaced = historicalRun(0)
    replaced.items = [
      ...replaced.items,
      { kind: 'assistant', key: 'run-0-extra', runId: 'run-0', segmentId: 'run-0-extra', text: reply(99), isFinal: true } as AgentEventItem,
    ]
    await render([replaced, ...Array.from({ length: 3 }, (_, index) => historicalRun(index + 1))])

    // The row's layout effect measured the new subtree synchronously in the
    // same commit. Dropping the "stale" measurement afterwards discards that
    // fresh value and reserves the deterministic estimate until ResizeObserver
    // reports again, which is exactly the one-frame mismatch H11 removed.
    assert.equal(
      rowHeight(),
      '2345px',
      `the replacement row reserved ${rowHeight()} instead of its fresh 2345px measurement; the stale-measurement drop must not discard a measurement taken for the new identity`,
    )
  } finally {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    if (originalOffsetHeight) {
      Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', originalOffsetHeight)
    } else {
      Reflect.deleteProperty(dom.window.HTMLElement.prototype, 'offsetHeight')
    }
  }
})

test('a streaming commit re-renders only the live turn group, not every mounted row', async () => {
  const { ChatScrollableTranscript } = await import('../../../packages/chat-ui/src/shells/ChatScrollableTranscript.tsx')
  const historicalTurnCount = 20
  const liveTurnIndex = historicalTurnCount
  const historicalRuns = Array.from({ length: historicalTurnCount }, (_, turnIndex) => historicalRun(turnIndex))
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  let userRenders = 0
  let agentRenders = 0
  // Stable callbacks, as the chat page provides via useCallback.
  const renderUserMessage = (entry: { text: string }) => {
    userRenders += 1
    return React.createElement('div', null, entry.text)
  }
  const renderAgentItem = (item: AgentEventItem) => {
    agentRenders += 1
    return item.kind === 'assistant' ? React.createElement('p', null, item.text) : null
  }
  const render = async (entries: ReturnType<typeof userEntry>[], runs: AgentRunEntry[]) => {
    await act(async () => {
      root.render(React.createElement(ChatScrollableTranscript, {
        userMessageEntries: entries,
        agentRunEntries: runs,
        renderUserMessage,
        renderAgentItem,
        visualStyle: 'inline-start',
        suppressEmptyState: true,
        isStreaming: true,
        scrollToBottomOnMount: true,
        virtualizeTurnGroups: {},
      }))
    })
    await act(async () => {})
  }

  try {
    let streamed = 'Working on it'
    // The chat page rebuilds every user entry object on each commit
    // (buildUserMessageEntryRecords with no previous records) and the runtime
    // republishes runs; mirror both so the memo boundaries face real inputs.
    const freshEntries = () => Array.from({ length: historicalTurnCount + 1 }, (_, turnIndex) => userEntry(turnIndex))
    await render(freshEntries(), [...historicalRuns, liveRun(liveTurnIndex, streamed)])
    const mountedRows = container.querySelectorAll('[data-chat-virtual-row="true"]').length
    assert.ok(mountedRows >= 2, `expected several mounted rows, saw ${mountedRows}`)
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-chat-virtual-row="true"]'))
    assert.ok(
      rows.slice(0, -1).every((row) => row.dataset.chatVirtualRowOverflow === 'clip'),
      'historical rows keep clipping replacement-layout mismatches',
    )
    assert.equal(
      rows.at(-1)?.dataset.chatVirtualRowOverflow,
      'visible',
      'the actively streaming tail must not clip a newly appended line before ResizeObserver delivers',
    )

    userRenders = 0
    agentRenders = 0
    streamed += ' and more tokens'
    // The runtime now preserves run identity for untouched turns, so only the
    // live run is a new object; user entries are still rebuilt per commit.
    await render(freshEntries(), [...historicalRuns, liveRun(liveTurnIndex, streamed)])

    // Only the live turn changed. Historical rows must be memo-stable across
    // identity-only churn, or every mounted user bubble (a read-only TipTap
    // editor) and agent body re-renders on every streaming frame.
    assert.ok(
      userRenders <= 1 && agentRenders <= 2,
      `a streaming commit re-rendered ${userRenders} user bubbles and ${agentRenders} agent items across ${mountedRows} mounted rows (only the live turn may re-render)`,
    )
  } finally {
    await act(async () => {
      root.unmount()
    })
    container.remove()
  }
})

test('an asynchronously hydrated virtual transcript initializes at the bottom under StrictMode', async () => {
  const { ChatScrollableTranscript } = await import('../../../packages/chat-ui/src/shells/ChatScrollableTranscript.tsx')
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const scrollTopByElement = new WeakMap<HTMLElement, number>()
  const elementPrototype = dom.window.HTMLElement.prototype
  const originalClientHeight = Object.getOwnPropertyDescriptor(elementPrototype, 'clientHeight')
  const originalClientWidth = Object.getOwnPropertyDescriptor(elementPrototype, 'clientWidth')
  const originalScrollHeight = Object.getOwnPropertyDescriptor(elementPrototype, 'scrollHeight')
  const originalScrollTop = Object.getOwnPropertyDescriptor(elementPrototype, 'scrollTop')
  const isTranscript = (element: HTMLElement) => (
    element.dataset.streamingStylePart === 'chat-scroll-container'
  )
  const transcriptScrollHeight = (element: HTMLElement) => {
    const content = element.firstElementChild
    if (!(content instanceof dom.window.HTMLElement)) return 0
    return Array.from(content.children).reduce((height, child) => {
      if (!(child instanceof dom.window.HTMLElement)) return height
      return height + (Number.parseFloat(child.style.height) || 0)
    }, 0)
  }

  Object.defineProperty(elementPrototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return isTranscript(this) ? 600 : (originalClientHeight?.get?.call(this) ?? 0)
    },
  })
  Object.defineProperty(elementPrototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return isTranscript(this) ? 800 : (originalClientWidth?.get?.call(this) ?? 0)
    },
  })
  Object.defineProperty(elementPrototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return isTranscript(this) ? transcriptScrollHeight(this) : (originalScrollHeight?.get?.call(this) ?? 0)
    },
  })
  Object.defineProperty(elementPrototype, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      return scrollTopByElement.get(this) ?? 0
    },
    set(this: HTMLElement, value: number) {
      const maximum = isTranscript(this) ? Math.max(0, transcriptScrollHeight(this) - 600) : Math.max(0, value)
      scrollTopByElement.set(this, Math.min(Math.max(0, Number(value) || 0), maximum))
    },
  })

  const render = async (entries: ReturnType<typeof userEntry>[], runs: AgentRunEntry[]) => {
    await act(async () => {
      root.render(React.createElement(React.StrictMode, null,
        React.createElement(ChatScrollableTranscript, {
          userMessageEntries: entries,
          agentRunEntries: runs,
          renderUserMessage: (entry: { text: string }) => React.createElement('div', null, entry.text),
          renderAgentItem: (item: AgentEventItem) => (
            item.kind === 'assistant' ? React.createElement('p', null, item.text) : null
          ),
          visualStyle: 'inline-start',
          suppressEmptyState: true,
          scrollToBottomOnMount: true,
          virtualizeTurnGroups: {},
        }),
      ))
    })
    await act(async () => {})
  }

  try {
    // The real internal page mounts before its surface-owned history arrives.
    // StrictMode also tears down and replays the first layout effect in dev.
    await render([], [])
    const entries = Array.from({ length: 24 }, (_, turnIndex) => userEntry(turnIndex))
    const runs = Array.from({ length: 24 }, (_, turnIndex) => historicalRun(turnIndex))
    await render(entries, runs)

    const transcript = container.querySelector<HTMLElement>('[data-streaming-style-part="chat-scroll-container"]')
    assert.ok(transcript, 'the scroll container mounted')
    assert.ok(transcript.scrollHeight > transcript.clientHeight, 'the hydrated transcript overflows')
    assert.equal(
      transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight,
      0,
      'surface-owned hydration should preserve initial bottom-follow instead of leaving the viewport at the first rows',
    )
    assert.ok(
      container.querySelector('[data-chat-virtual-row-key="user-23"]'),
      'the virtualizer should mount the tail while initial bottom-follow is active',
    )
  } finally {
    await act(async () => {
      root.unmount()
    })
    container.remove()
    for (const [key, descriptor] of [
      ['clientHeight', originalClientHeight],
      ['clientWidth', originalClientWidth],
      ['scrollHeight', originalScrollHeight],
      ['scrollTop', originalScrollTop],
    ] as const) {
      if (descriptor) Object.defineProperty(elementPrototype, key, descriptor)
      else Reflect.deleteProperty(elementPrototype, key)
    }
  }
})
