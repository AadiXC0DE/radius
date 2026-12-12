import '../src/renderer/shared/styles/browser-shell.css'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import type { ToolItem } from '@inspector/chat-core'
import { TodosToolPresentation } from '../../packages/chat-ui/src/tools/Todos/Presentation'
import { TodosTool } from '../../packages/chat-ui/src/tools/Todos/Container'
import { SharedAgentItemRenderer } from '../../packages/chat-ui/src/agent-items/SharedAgentItemRenderer'
import { ToolHostProvider } from '../../packages/chat-ui/src/tools/ToolHostContext'
import { planProgressFromToolItem } from '../src/renderer/features/chat/plan-progress/plan-progress-model'
import { PlanProgressPill } from '../src/renderer/features/chat/plan-progress/plan-progress-pill'

const cell: React.CSSProperties = { width: 380, padding: 12, boxSizing: 'border-box' }

type Todo = { id: string; content: string; status: string }
const todos = (...rows: Array<[string, string]>): Todo[] =>
  rows.map(([status, content], index) => ({ id: String(index + 1), content, status }))

const todoWrite = (list: Todo[]): ToolItem => ({
  kind: 'tool', key: 'todo', runId: 'run', callId: 'todo', label: 'Planning', status: 'completed',
  toolName: 'TodoWrite', payload: { args: { todos: list } },
})

const creation = {
  'todos-codex': todos(['TODO_STATUS_COMPLETED', 'Read the issue'], ['inProgress', 'Write the fix'], ['TODO_STATUS_PENDING', 'Open the PR']),
  'todos-snake': todos(['completed', 'Read the issue'], ['in_progress', 'Write the fix'], ['pending', 'Open the PR'], ['cancelled', 'Skip the docs']),
  'todos-enum': todos(['TODO_STATUS_COMPLETED', 'Read the issue'], ['TODO_STATUS_IN_PROGRESS', 'Write the fix'], ['TODO_STATUS_PENDING', 'Open the PR'], ['TODO_STATUS_CANCELLED', 'Skip the docs']),
}
const pillTool = todoWrite(todos(['TODO_STATUS_COMPLETED', 'Read the issue'], ['inProgress', 'Write the fix'], ['pending', 'Open the PR'], ['TODO_STATUS_CANCELLED', 'Skip the docs']))
const pill = planProgressFromToolItem(pillTool)
const mergedTool = todoWrite(todos(['TODO_STATUS_COMPLETED', 'Read the issue'], ['pending', 'Write the fix']))

;(window as unknown as { __pill: unknown }).__pill = pill

function Cases() {
  return (
    <ToolHostProvider value={{ isGlobalStreaming: false, pendingMcpToolCalls: [] }}>
      <div style={{ padding: 8 }}>
        {Object.entries(creation).map(([id, list]) => (
          <div key={id} id={id} style={cell}>
            <TodosToolPresentation active={false} globalIsStreaming={false} todos={list as never} />
          </div>
        ))}
        <div id="update-codex" style={cell}>
          <TodosToolPresentation active={false} globalIsStreaming={false} merge totalCount={3} todos={todos(['inProgress', 'Write the fix']) as never} />
        </div>
        <div id="update-enum" style={cell}>
          <TodosToolPresentation active={false} globalIsStreaming={false} merge totalCount={3} todos={todos(['TODO_STATUS_COMPLETED', 'Read the issue']) as never} />
        </div>
        <div id="tool-todowrite" style={cell}>
          <TodosTool item={mergedTool} payload={mergedTool.payload} />
        </div>
        <div id="shared-todowrite" style={cell}>
          <SharedAgentItemRenderer item={mergedTool} />
        </div>
        <div id="pill" style={{ ...cell, width: 420, paddingTop: 170 }}>
          {pill ? <PlanProgressPill plan={pill} /> : 'no plan'}
        </div>
      </div>
    </ToolHostProvider>
  )
}

createRoot(document.getElementById('root')!).render(<Cases />)
