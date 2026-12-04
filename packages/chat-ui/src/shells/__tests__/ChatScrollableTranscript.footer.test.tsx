// @vitest-environment jsdom
// Completed-footer policy, independently covering active work and compaction exceptions.
import * as React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentEventItem } from '@inspector/chat-core'
import { ChatScrollableTranscript } from '../ChatScrollableTranscript'

vi.mock('@lobehub/icons', () => ({ Claude: () => null }))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
let container: HTMLDivElement, root: Root
const work: AgentEventItem = { kind: 'tool', key: 'work', runId: 'run', callId: 'work', toolName: 'Read',
  label: 'Read sample', status: 'completed', startedAtMs: 1_000, completedAtMs: 38_000 }
const answer: AgentEventItem = { kind: 'assistant', key: 'answer', runId: 'run', segmentId: 'answer',
  phase: 'final_answer', text: 'Final answer', isFinal: true, startedAtMs: 38_000 }
const compaction: AgentEventItem = { ...work, key: 'compact', callId: 'compact', toolName: 'CodexCompaction',
  tool: { kind: 'compaction' }, label: 'Compacted context' }
const systemCompaction: AgentEventItem = { kind: 'system', key: 'compact', runId: 'run', level: 'info', display: 'status', message: '[compacted]' }
const selector = '[data-streaming-style-part="worked-disclosure"]'
const footer = () => container.querySelector(selector)?.classList.contains('border-b') ?? false
const count = () => container.querySelectorAll(selector).length
const toggle = async () => act(async () => { container.querySelector<HTMLButtonElement>('[data-streaming-style-part="worked-disclosure-button"]')!.click() })
const render = async (items: AgentEventItem[], isStreaming = false) => act(async () => root.render(
  <ChatScrollableTranscript userMessageEntries={[{ key: 'user', turnIndex: 0, messageIndex: 0, text: 'Prompt' }]}
    agentRunEntries={[{ key: 'run', runId: 'run', turnIndex: 0, items }]} isStreaming={isStreaming}
    renderUserMessage={() => null} renderAgentItem={item => <div>{item.kind === 'assistant' ? item.text : item.kind === 'tool' ? item.label : ''}</div>}
    visualStyle="inline-start" suppressEmptyState />,
))
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(40_000); container = document.createElement('div'); document.body.append(container); root = createRoot(container) })
afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers() })

it('C1: completed ordinary work has a footer before its answer, collapsed and expanded', async () => {
  await render([work, answer])
  expect(container.textContent).toContain('Worked for 37s')
  expect(footer()).toBe(true)
  await toggle(); expect(footer()).toBe(true)
  await toggle(); expect(footer()).toBe(true)
  expect(count()).toBe(1)
})
it('C1 control: active work has neither restored footer nor active header rule', async () => {
  await render([{ ...work, status: 'streaming', completedAtMs: undefined }], true)
  expect(count()).toBe(1)
  expect(footer()).toBe(false)
  expect(container.querySelector('[data-streaming-style-part="worked-disclosure-divider"]')).toBeNull()
})
it('C1 control: completed work without following content has no footer', async () => {
  await render([work]); expect(count()).toBe(1); expect(footer()).toBe(false)
})
it.each([['tool', compaction], ['system', systemCompaction]] as const)('C1 control: trailing %s compaction supplies its own divider even expanded', async (_name, marker) => {
  await render([work, marker, answer]); expect(count()).toBe(1); expect(footer()).toBe(false)
  await toggle(); expect(footer()).toBe(false)
  await toggle(); expect(footer()).toBe(false)
})
it.each([['tool', compaction], ['system', systemCompaction]] as const)('C1: %s compaction followed by work separates the answer only while expanded', async (_name, marker) => {
  await render([work, marker, { ...work, key: 'continued', callId: 'continued' }, answer])
  expect(count()).toBe(1); expect(footer()).toBe(false)
  await toggle(); expect(footer()).toBe(true)
  await toggle(); expect(footer()).toBe(false)
})
it('C1 control: compaction without work does not create a Worked disclosure', async () => {
  await render([compaction, answer]); expect(count()).toBe(0); expect(footer()).toBe(false)
})
