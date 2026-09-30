// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import type { ToolItem } from '@inspector/chat-core'

import { CodexReadTool } from '../CodexRead/Container'
import { CodexSearchTool } from '../CodexSearch/Container'
import { CodexLsTool } from '../CodexLs/Container'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const item: ToolItem = {
  kind: 'tool', key: 'command', runId: 'run', callId: 'command',
  label: 'Command', status: 'completed', toolName: 'CodexCommandExec',
}

const cases = [
  { name: 'read', Tool: CodexReadTool, command: 'cat example.txt', early: 'EARLY\n', late: 'LATE\n', summary: '2 lines', fallback: '1 lines' },
  { name: 'search', Tool: CodexSearchTool, command: 'rg -n needle .', early: 'early.ts:1:needle\n', late: 'late.ts:2:needle\n', summary: '2 matches in 2 files', fallback: '1 match in 1 file' },
  { name: 'list', Tool: CodexLsTool, command: 'ls .', early: 'early.ts\n', late: 'late.ts\n', summary: '2 files', fallback: '1 file' },
]

for (const { name, Tool, command, early, late, summary, fallback } of cases) {
  it(`${name} uses the completed aggregate when the stream missed the prefix`, async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<Tool item={item} payload={{ args: { command }, streamingOutput: late, result: { success: { command, stdout: early + late } } }} />))
      expect(container.textContent).toContain(summary)
      // Interrupted/legacy streams without a final aggregate still retain output.
      await act(async () => root.render(<Tool item={item} payload={{ args: { command }, streamingOutput: late }} />))
      expect(container.textContent).toContain(fallback)
      // An authoritative empty result must not resurrect stale streamed rows.
      await act(async () => root.render(<Tool item={item} payload={{ args: { command }, streamingOutput: late, result: { success: { command, stdout: '' } } }} />))
      expect(container.textContent).not.toContain(fallback)
    } finally {
      act(() => root.unmount())
    }
  })
}
