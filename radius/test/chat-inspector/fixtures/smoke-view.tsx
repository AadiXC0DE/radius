import React from 'react'
import { createRoot } from 'react-dom/client'
import { ChatInspector } from '../../../src/renderer/features/chat/inspector/chat-inspector'
import type { ChatInspectorApi } from '../../../src/shared/chat/inspector'
const api: ChatInspectorApi = request => (window as any).inspectorSmoke.request(request)
const root = document.createElement('div')
root.className = 'codex-subagent-parent'; root.dataset.customSummary = 'true'
document.body.append(root)
const theme = document.createElement('style')
theme.textContent = `*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#faf9f7;color:#292823;--theme-fg-primary:#292823;--theme-fg-secondary:#69675f;--theme-fg-muted:#8e8b84;--theme-border-default:#e8e6e1;--chat-surface-elevated:#fff;--theme-surface-hover:#f3f2ef;--interaction-duration:80ms}button,input,select{font:inherit;color:inherit}button{border:0;background:none} .codex-subagent-parent{position:relative;height:100vh}.codex-subagent-parent-content{height:100%;padding:52px 44px}.transcript{max-width:640px;margin:auto;line-height:1.7}.transcript h1{font-size:20px}.composer{position:absolute;bottom:28px;left:32px;width:calc(100% - 360px);border:1px solid #ddd;border-radius:16px;padding:20px;background:#fff}.reply{border-radius:14px;background:#f0eeea;padding:16px;margin:24px 0}@container chat-summary(max-width:1079px){.composer{width:calc(100% - 64px)}}`
document.head.append(theme)
createRoot(root).render(<>
  <main className="codex-subagent-parent-content"><div className="transcript"><h1>Chat inspector</h1><div className="reply">Add worktree and pull request status to the chat.</div><p>The inspector shares one snapshot with the native tab indicators. Checks, reviews and merge readiness remain separate.</p><p>Opening attachments and child chats keeps this conversation and its draft mounted.</p></div><div className="composer"><input aria-label="Draft message" placeholder="Ask a follow-up…" defaultValue="Keep my draft" /></div></main>
  <ChatInspector conversationId="inspector-smoke" workspacePath="/fixture/worktree" api={api}
    agents={[{ threadId: 'child-1', name: 'Atlas', status: 'running', updatedAt: Date.now() }, { threadId: 'child-2', name: 'Lyra', status: 'completed', updatedAt: Date.now() }] as any}
    onOpenSubagent={id => (window as any).inspectorSmoke.record({ child: id })}
    onOpenTarget={target => (window as any).inspectorSmoke.record({ target })}
    onOpenChanges={() => (window as any).inspectorSmoke.record({ diff: true })}
    plan={{ key: 'plan', totalCount: 3, completedCount: 2, currentStepIndex: 2, steps: [{ id: '1', content: 'Wire shared status service', status: 'completed' }, { id: '2', content: 'Add native tab indicators', status: 'completed' }, { id: '3', content: 'Verify inspector behavior', status: 'in_progress' }] }} />
</>)
