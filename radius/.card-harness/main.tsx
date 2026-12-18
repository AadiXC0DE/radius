import '../src/renderer/shared/styles/browser-shell.css'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { IncrementalAgentProcessor, type AgentEvent, type AgentEventItem, type ToolItem } from '@inspector/chat-core'
import { SharedStreamingAgentItemRenderer } from '../../packages/chat-ui/src/agent-items/SharedStreamingAgentItemRenderer'
import { ToolEventRenderer } from '../../packages/chat-ui/src/tools/ToolEventRenderer'
import { ToolHostProvider } from '../../packages/chat-ui/src/tools/ToolHostContext'

// The four things from the review on #472, each in its own section.
const tool = (event: Partial<AgentEvent> & { subtype: string; callId: string; toolName: string }) =>
  ({ type: 'tool_call', toolLabel: `Running ${event.toolName}`, __adapter: 'claude-code', ...event }) as AgentEvent

const todos = [
  { id: '1', content: 'Read the issue', status: 'completed' },
  { id: '2', content: 'Write the fix', status: 'in_progress' },
  { id: '3', content: 'Open the PR', status: 'pending' },
]

const permissionRequest = {
  permissionId: 'perm-1', requestId: 'req-1', provider: 'claude-code', summary: 'Run `pnpm dev`',
}

const log = Array.from({ length: 20_000 }, (_, index) => `[build] step ${index + 1} ok`).join('\n')

const turn: AgentEvent[] = [
  tool({ subtype: 'started', callId: 'todo-1', toolName: 'TodoWrite', args: { todos } }),
  tool({ subtype: 'completed', callId: 'todo-1', toolName: 'TodoWrite', args: { todos }, result: { success: {} } }),
  // Stopped while the command still waits on its approval prompt; the
  // processor settles it as cancelled, with no exit code or error.
  tool({ subtype: 'pending', callId: 'bash-stop', toolName: 'Bash', toolLabel: 'Running command', args: { command: 'pnpm db:reset' }, permissionRequest } as never),
  { type: 'result', __adapter: 'claude-code' } as unknown as AgentEvent,
]

// A command still running when the user stops and sends the next message:
// the new run settles the old one's in-progress tools as cancelled.
const nextRun: AgentEvent[] = [
  tool({ subtype: 'started', callId: 'bash-run', toolName: 'Bash', toolLabel: 'Running command', args: { command: 'pnpm dev' }, runId: 'run-1' } as never),
  tool({ subtype: 'streaming', callId: 'bash-run', toolName: 'Bash', streamingOutput: 'ready on http://localhost:3000', runId: 'run-1' } as never),
  { type: 'assistant', text: 'Next question', isFinal: true, runId: 'run-2', __adapter: 'claude-code' } as unknown as AgentEvent,
]

const items = [
  ...new IncrementalAgentProcessor().processEvents(turn, { isStreaming: false, adapterId: 'claude-code' }).items,
  ...new IncrementalAgentProcessor().processEvents(nextRun, { isStreaming: true, adapterId: 'claude-code' }).items,
]
const byCall = (callId: string) => items.find((item): item is ToolItem => item.kind === 'tool' && item.callId === callId)
// The transcript item a call ended up in (a "Ran" group for a plain command).
const holderOf = (callId: string) => items.find((item) => item.kind === 'tool'
  ? item.callId === callId
  : ((item as { items?: ToolItem[] }).items ?? []).some((inner) => inner.callId === callId))
const statusOf = (callId: string) => items.flatMap((item) => item.kind === 'tool' ? [item] : ((item as { items?: ToolItem[] }).items ?? []))
  .find((tool) => tool.callId === callId)?.status

function TranscriptSection({ id, item, callId }: { id: string; item: AgentEventItem | undefined; callId: string }) {
  return (
    <section id={id} data-status={statusOf(callId) ?? 'missing'} data-kind={item?.kind ?? 'missing'}
      style={{ width: 460, padding: 12, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {item ? (
        <SharedStreamingAgentItemRenderer
          item={item}
          isStreaming={false}
          renderTool={(toolItem) => <ToolEventRenderer item={toolItem} />}
          renderFallback={(fallback) => <ToolEventRenderer item={fallback as ToolItem} />}
        />
      ) : 'missing'}
    </section>
  )
}

const bigLog: ToolItem = {
  kind: 'tool', key: 'log', runId: 'run', callId: 'log', label: 'Running command', status: 'completed', toolName: 'Bash',
  tool: { kind: 'terminal', protocol: 'bash', isExploreLike: false, command: 'pnpm build' },
  payload: { args: { command: 'pnpm build' }, result: { success: { stdout: log, exitCode: 0 } } },
}

const task: ToolItem = {
  kind: 'tool', key: 'task', runId: 'run', callId: 'task', label: 'Running task', status: 'completed', toolName: 'Task',
  payload: { args: { description: 'Run the bridge tests' } },
  contentHistory: [
    { type: 'tool', content: 'Ran pnpm exec tsx --tsconfig tsconfig.test.json --test test/codex-bridge/codex-bridge.test.ts test/pi/pi-write-diff-tracker.test.ts' },
    { type: 'text', content: 'All passing.' },
  ],
}

function Section({ id, item }: { id: string; item: ToolItem | undefined }) {
  return (
    <section id={id} data-status={item?.status ?? 'missing'}
      style={{ width: 460, padding: 12, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {item ? <ToolEventRenderer item={item} /> : 'missing'}
    </section>
  )
}

function Cases() {
  return (
    <ToolHostProvider value={{ isGlobalStreaming: false, pendingMcpToolCalls: [] }}>
      <div style={{ padding: 8 }}>
        <Section id="plan" item={byCall('todo-1')} />
        <Section id="stopped" item={byCall('bash-stop')} />
        <TranscriptSection id="abandoned" item={holderOf('bash-run')} callId="bash-run" />
        <Section id="log" item={bigLog} />
        <Section id="task" item={task} />
      </div>
    </ToolHostProvider>
  )
}

createRoot(document.getElementById('root')!).render(<Cases />)
