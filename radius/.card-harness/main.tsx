import '../src/renderer/shared/styles/browser-shell.css'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { IncrementalAgentProcessor, type AgentEvent, type ToolItem } from '@inspector/chat-core'
import { ChatInput } from '../../packages/chat-ui/src/composer/ChatInput'
import { PermissionApprovalCard } from '../../packages/chat-ui/src/tools/PermissionApproval'
import { ToolHostProvider } from '../../packages/chat-ui/src/tools/ToolHostContext'
import { ToolEventRenderer } from '../../packages/chat-ui/src/tools/ToolEventRenderer'
import { SharedStreamingAgentItemRenderer } from '../../packages/chat-ui/src/agent-items/SharedStreamingAgentItemRenderer'
import { SharedAgentItemRenderer } from '../../packages/chat-ui/src/agent-items/SharedAgentItemRenderer'
import { normalizeCodeFences } from '../../packages/chat-ui/src/markdown/normalizeCodeFences'

declare global {
  interface Window { __replies: unknown[]; __fences: Record<string, string>; __timing: string[] }
}
window.__replies = []

// #603: the real composer with a pending command approval in it, the way
// use-chat-composer passes the card, and a link in the draft.
const approval: ToolItem = {
  kind: 'tool', key: 'perm', runId: 'run', callId: 'perm', label: 'Command', toolName: 'Bash', status: 'pending',
  permissionRequest: {
    permissionId: 'perm-1', requestId: 'req-1', provider: 'codex', summary: 'Run pnpm db:reset',
    details: { command: 'pnpm db:reset', cwd: '/workspace/app', reason: 'Reset the local database' },
    decisions: [{ id: 'allow_once', label: 'Allow once' }, { id: 'deny', label: 'Deny' }],
  },
}

function Composer() {
  const [value, setValue] = React.useState('Check example.com/docs first')
  const host = React.useMemo(() => ({
    pendingMcpToolCalls: [],
    onPermissionReply: async (reply: unknown) => {
      window.__replies.push(reply)
      return { ok: true }
    },
  }), [])
  return (
    <ToolHostProvider value={host}>
      <section id="composer" style={{ width: 520, padding: '220px 12px 12px', boxSizing: 'border-box' }}>
        <ChatInput
          value={value}
          onChange={setValue}
          editor={{ htmlValue: '<p>Check <a href="https://example.com/docs">example.com/docs</a> first</p>' }}
          questionContent={<PermissionApprovalCard key="perm-1" item={approval} />}
        />
      </section>
    </ToolHostProvider>
  )
}

// #602: the issue's repros as assistant messages, through the same processor
// and renderer a chat turn uses.
const nl = String.fromCharCode(10)
const cr = String.fromCharCode(13)
const messages: Record<string, string> = {
  'info-string': ['```md', '```ts', 'const a = 1', '```', '', '```Python', 'print(1)', '```'].join(nl),
  'inline-span': ['Use ```hello``` here.', '', '```Python', 'print(1)', '```'].join(nl),
  crlf: ['```ts', 'x', '```', 'The end'].join(cr + nl),
  'trailing-space': ['```ts', 'x', '``` ', 'The end'].join(nl),
}
window.__fences = Object.fromEntries(Object.entries(messages).map(([id, text]) => [id, normalizeCodeFences(text)]))

window.__timing = [16_000, 32_000, 64_000].map((k) => {
  const line = 'x```a'.repeat(k)
  normalizeCodeFences(line)
  const start = performance.now()
  for (let i = 0; i < 3; i++) normalizeCodeFences(line)
  return `${line.length} chars: ${((performance.now() - start) / 3).toFixed(1)}ms`
})

function Message({ id, text }: { id: string; text: string }) {
  const items = new IncrementalAgentProcessor().processEvents(
    [{ type: 'assistant', text, isFinal: true, __adapter: 'claude-code' } as AgentEvent],
    { isStreaming: false, adapterId: 'claude-code' },
  ).items
  return (
    <section id={id} style={{ width: 460, padding: 12, boxSizing: 'border-box' }}>
      {items.map((item) => (
        <SharedStreamingAgentItemRenderer
          key={item.key}
          item={item}
          isStreaming={false}
          renderTool={(toolItem) => <ToolEventRenderer item={toolItem} />}
          renderFallback={(fallback, streaming) => <SharedAgentItemRenderer item={fallback} isStreaming={streaming} />}
        />
      ))}
    </section>
  )
}

function Cases() {
  return (
    <ToolHostProvider value={{ isGlobalStreaming: false, pendingMcpToolCalls: [] }}>
      <div style={{ padding: 8 }}>
        <Composer />
        {Object.entries(messages).map(([id, text]) => <Message key={id} id={id} text={text} />)}
      </div>
    </ToolHostProvider>
  )
}

createRoot(document.getElementById('root')!).render(<Cases />)
