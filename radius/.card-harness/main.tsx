import '../src/renderer/shared/styles/browser-shell.css'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { TaskToolPresentation } from '../../packages/chat-ui/src/tools/Task/Presentation'
import { TerminalToolPresentation } from '../../packages/chat-ui/src/tools/Terminal/Presentation'
import { TodosToolPresentation } from '../../packages/chat-ui/src/tools/Todos/Presentation'
import { PlanModeToggle } from '../../packages/chat-ui/src/composer/PlanModeToggle'
import { UserMessage } from '../../packages/chat-ui/src/UserMessage/UserMessage'
import { ChatMessageEditingContext } from '../../packages/chat-ui/src/contexts/ChatMessageEditingContext'

const output = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n')
const cell: React.CSSProperties = { width: 360, padding: 12, boxSizing: 'border-box' }

function Cards() {
  return (
    <div style={{ padding: 8 }}>
      <div id="task-done" style={cell}>
        <TaskToolPresentation description="Survey the repo" active={false} wasCancelled={false} activityText="Read 3 files" contentHistory={[{ type: 'text', content: 'Found three packages.' }]} />
      </div>
      <div id="task-cancelled" style={cell}>
        <TaskToolPresentation description="Run the migration" active={false} wasCancelled activityText="Cancelled" contentHistory={[]} />
      </div>
      <div id="task-active" style={cell}>
        <TaskToolPresentation description="Explore the codebase" active wasCancelled={false} activityText="Reading files" contentHistory={[{ type: 'tool', content: 'Read package.json' }]} />
      </div>
      <div id="terminal" style={cell}>
        <TerminalToolPresentation active={false} wasCancelled={false} hasError={false} command="pnpm test" output={output} />
      </div>
      <div id="todos" style={cell}>
        <TodosToolPresentation active={false} globalIsStreaming={false} todos={[{ id: '1', content: 'Write the fix', status: 'in_progress' }, { id: '2', content: 'Add a test', status: 'pending' }, { id: '3', content: 'Open the PR', status: 'completed' }]} />
      </div>
      <div id="ctl-plan" style={cell}>
        <PlanModeToggle label="Plan mode control" />
      </div>
      <div id="ctl-group" style={cell}>
        <div className="group/task-card" style={{ display: 'flex', gap: 8, padding: 8, border: '1px solid #ddd' }}>
          <span className="group-hover/task-card:opacity-0">shown at rest</span>
          <span className="opacity-0 group-hover/task-card:opacity-100">shown on hover</span>
        </div>
      </div>
      <div id="edit-toolbar" style={{ width: 520, padding: 12, boxSizing: 'border-box' }}>
        <ChatMessageEditingContext.Provider value={{ editingKey: null, editingIndex: null, setEditingState() {}, requestedEdit: { key: 'm1', nonce: 1 }, acknowledgeEditRequest() {} }}>
          <UserMessage text="Fix the header spacing" messageKey="m1" messageIndex={0} enableEditing providerOptions={[]} modelOptions={[]} turnIndex={0}
            onRequestElementSelector={() => {}} onRequestScreenshotSelector={() => {}} consoleLogs={{ entries: ['log'] }} />
        </ChatMessageEditingContext.Provider>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Cards />)
