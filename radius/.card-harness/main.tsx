import '../src/renderer/shared/styles/browser-shell.css'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { IncrementalAgentProcessor, type AgentEvent, type AgentEventItem, type ToolItem } from '@inspector/chat-core'
import { SharedStreamingAgentItemRenderer } from '../../packages/chat-ui/src/agent-items/SharedStreamingAgentItemRenderer'
import { SharedAgentItemRenderer } from '../../packages/chat-ui/src/agent-items/SharedAgentItemRenderer'
import { ToolEventRenderer } from '../../packages/chat-ui/src/tools/ToolEventRenderer'
import { ToolHostProvider } from '../../packages/chat-ui/src/tools/ToolHostContext'

// One Claude Code turn with all three activity types, as the agent runner
// emits it. `live` stops mid-turn; `restored` is the whole turn replayed from
// a journal after the fact.
const tool = (event: Partial<AgentEvent> & { subtype: string; callId: string; toolName: string }) =>
  ({ type: 'tool_call', toolLabel: `Running ${event.toolName}`, __adapter: 'claude-code', ...event }) as AgentEvent

const permissionRequest = {
  permissionId: 'perm-1', requestId: 'req-1', provider: 'claude-code', summary: 'Run `pnpm test`',
}

const todos = (third: string) => [
  { id: '1', content: 'Read the issue', status: 'completed' },
  { id: '2', content: 'Write the fix', status: 'in_progress' },
  { id: '3', content: 'Open the PR', status: third },
]

const turn: AgentEvent[] = [
  { type: 'assistant', text: 'Starting with the repo layout.', isFinal: true, __adapter: 'claude-code' } as AgentEvent,
  tool({ subtype: 'started', callId: 'todo-1', toolName: 'TodoWrite', args: { todos: todos('pending') } }),
  tool({ subtype: 'completed', callId: 'todo-1', toolName: 'TodoWrite', args: { todos: todos('pending') }, result: { success: {} } }),
  // Went through an approval prompt, so it isn't part of a "Ran" group.
  tool({ subtype: 'started', callId: 'bash-1', toolName: 'Bash', toolLabel: 'Running command', args: { command: 'pnpm test' }, permissionRequest } as never),
  tool({ subtype: 'completed', callId: 'bash-1', toolName: 'Bash', args: { command: 'pnpm test' }, result: { success: { stdout: '12 passed\n', exitCode: 0 } } }),
  tool({ subtype: 'started', callId: 'task-1', toolName: 'Task', toolLabel: 'Running task', args: { description: 'Survey the repo', prompt: 'List the packages' } }),
  tool({ subtype: 'thinking_delta', callId: 'task-1', toolName: 'Task', thinkingDelta: 'Start with the workspace file.', timestampMs: 1_000 }),
  tool({ subtype: 'streaming', callId: 'task-1', toolName: 'Task', streamingOutput: 'Read pnpm-workspace.yaml', timestampMs: 4_000 }),
  tool({ subtype: 'text_delta', callId: 'task-1', toolName: 'Task', textDelta: 'Found **three** packages: `radius`, `chat-ui` and `chat-core`.' }),
  tool({ subtype: 'completed', callId: 'task-1', toolName: 'Task', result: { success: { content: 'Found three packages.' } } }),
]
// Mid-turn: the task is still running and its last activity is a tool line.
const live = turn.slice(0, 8)

function process(events: AgentEvent[], isStreaming: boolean) {
  return new IncrementalAgentProcessor().processEvents(events, { isStreaming, adapterId: 'claude-code' }).items
}

function Transcript({ id, items, isStreaming }: { id: string; items: AgentEventItem[]; isStreaming: boolean }) {
  return (
    <ToolHostProvider value={{ isGlobalStreaming: isStreaming, pendingMcpToolCalls: [] }}>
      <section id={id} data-items={items.map((item) => item.kind === 'tool' ? `tool:${(item as ToolItem).toolName}` : item.kind).join(',')}
        style={{ width: 460, padding: 12, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {items.map((item, index) => (
          <SharedStreamingAgentItemRenderer
            key={item.key}
            item={item}
            isStreaming={isStreaming && index === items.length - 1}
            renderTool={(toolItem) => <ToolEventRenderer item={toolItem} />}
            renderFallback={(fallback, streaming) => fallback.kind === 'tool'
              ? <ToolEventRenderer item={fallback} />
              : <SharedAgentItemRenderer item={fallback} isStreaming={streaming} />}
          />
        ))}
      </section>
    </ToolHostProvider>
  )
}

// The fallback renderer on its own, for its todo and shell branches.
const fallbackItems: ToolItem[] = [
  { kind: 'tool', key: 'fb-todo', runId: 'run', callId: 'fb-todo', label: 'Planning', status: 'completed', toolName: 'TodoWrite', payload: { args: { todos: todos('pending') } } },
  { kind: 'tool', key: 'fb-bash', runId: 'run', callId: 'fb-bash', label: 'Running command', status: 'completed', toolName: 'bash', payload: { args: { command: 'git status' }, result: { success: { output: 'nothing to commit\n' } } } },
]

function Cases() {
  return (
    <div style={{ padding: 8 }}>
      <Transcript id="live" items={process(live, true)} isStreaming />
      <Transcript id="restored" items={process(turn, false)} isStreaming={false} />
      <ToolHostProvider value={{ isGlobalStreaming: false, pendingMcpToolCalls: [] }}>
        <section id="fallback" style={{ width: 460, padding: 12, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {fallbackItems.map((item) => <SharedAgentItemRenderer key={item.key} item={item} />)}
        </section>
      </ToolHostProvider>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Cases />)
