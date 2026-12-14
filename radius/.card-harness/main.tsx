import '../src/renderer/shared/styles/browser-shell.css'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { IncrementalAgentProcessor, type AgentEvent, type AgentRunEntry } from '@inspector/chat-core'
import { SharedStreamingAgentItemRenderer } from '../../packages/chat-ui/src/agent-items/SharedStreamingAgentItemRenderer'
import { SharedAgentItemRenderer } from '../../packages/chat-ui/src/agent-items/SharedAgentItemRenderer'
import { ToolEventRenderer } from '../../packages/chat-ui/src/tools/ToolEventRenderer'
import { ToolHostProvider } from '../../packages/chat-ui/src/tools/ToolHostContext'
import { FileChangesSummaryCard, collectChatFileChanges } from '../../packages/chat-ui/src/shells/ChatFileChangesSummary'

// A Claude Code turn with two edits, the way a restored chat replays them.
// The tool results carry only a diff, no line counts, so the UI counts.
const edit = (callId: string, path: string, diff: string): AgentEvent[] => [
  { type: 'tool_call', subtype: 'started', callId, toolName: 'Edit', toolLabel: 'Editing', __adapter: 'claude-code', args: { file_path: path } },
  { type: 'tool_call', subtype: 'completed', callId, toolName: 'Edit', toolLabel: 'Edited', __adapter: 'claude-code', args: { file_path: path }, result: { success: { path, diffString: diff } } },
] as AgentEvent[]

const lines = (...rows: string[]) => [...rows, ''].join('\n')

// One comment line changed: +1 -1.
const sql = lines(
  '--- a/db/schema.sql',
  '+++ b/db/schema.sql',
  '@@ -1,3 +1,3 @@',
  ' CREATE TABLE users (',
  '-  -- TODO: add email',
  '+  -- email is required',
  '   id INTEGER PRIMARY KEY',
)
// Same change but the comment starts the line: +1 -1.
const sqlTopLevel = lines(
  '--- a/db/seed.sql',
  '+++ b/db/seed.sql',
  '@@ -1,2 +1,2 @@',
  '--- seed data for local dev',
  '+-- seed data for tests',
  ' INSERT INTO users VALUES (1);',
)
// Frontmatter removed: +0 -3.
const markdown = lines(
  '--- a/docs/post.md',
  '+++ b/docs/post.md',
  '@@ -1,4 +1,1 @@',
  '----',
  '-title: Hello',
  '----',
  ' Body',
)

const events = [...edit('e1', 'db/schema.sql', sql), ...edit('e2', 'db/seed.sql', sqlTopLevel), ...edit('e3', 'docs/post.md', markdown)]
const items = new IncrementalAgentProcessor().processEvents(events, { isStreaming: false, adapterId: 'claude-code' }).items
const run: AgentRunEntry = { key: 'run', runId: 'run', turnIndex: 0, turnId: 'turn', items }
const files = collectChatFileChanges(items)
;(window as unknown as { __files: unknown }).__files = files.map((file) => ({ path: file.path, additions: file.additions, deletions: file.deletions }))

function Cases() {
  return (
    <ToolHostProvider value={{ isGlobalStreaming: false, pendingMcpToolCalls: [] }}>
      <div style={{ padding: 8 }}>
        <section id="transcript" style={{ width: 460, padding: 12, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {items.map((item) => (
            <SharedStreamingAgentItemRenderer
              key={item.key}
              item={item}
              isStreaming={false}
              renderTool={(tool) => <ToolEventRenderer item={tool} />}
              renderFallback={(fallback, streaming) => fallback.kind === 'tool'
                ? <ToolEventRenderer item={fallback} />
                : <SharedAgentItemRenderer item={fallback} isStreaming={streaming} />}
            />
          ))}
        </section>
        <section id="summary" style={{ width: 460, padding: 12, boxSizing: 'border-box' }}>
          <FileChangesSummaryCard run={run} files={files} />
        </section>
      </div>
    </ToolHostProvider>
  )
}

createRoot(document.getElementById('root')!).render(<Cases />)
