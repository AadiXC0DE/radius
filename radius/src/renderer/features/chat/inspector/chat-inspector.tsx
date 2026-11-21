import * as React from 'react'
import { GitBranch, Layers, ChevronDown, ChevronRight, ExternalLink, X, Plus, RefreshCw, Paperclip, MoreHorizontal, FileDiff, ListChecks, Users, Terminal } from 'lucide-react'
import type { SubagentSummary } from '@inspector/chat-core'
import type { ActivePlanProgress } from '../plan-progress/plan-progress-model'
import type { CitationSourceSnapshot } from '../components/citation-hydration-helpers'
import { parsePullRequestUrl, pullRequestIndicator, pullRequestStatusLabel, type ChatInspectorApi, type InspectorAttachmentKind, type InspectorPullRequest } from '@shared/chat/inspector'
import { useChatInspector } from './inspector-client'
import { subscribeChatInspectorOpen } from './inspector-navigation'
import { CodexInspectorIcon, type CodexInspectorIconName } from './codex-inspector-icon'
import './chat-inspector.css'

export function InspectorPrIcon({ pr }: { pr: InspectorPullRequest }) {
  const status = pullRequestIndicator(pr)
  const icon: CodexInspectorIconName = pr.state !== 'open' ? pr.state : ['ready', 'pending', 'failed', 'queued'].includes(status) ? 'status' : 'open'
  return <span className="chat-inspector-pr-icon" data-status={status}><CodexInspectorIcon name={icon} /></span>
}
function Section({ title, icon, children, count }: { title: string; icon: React.ReactNode; children: React.ReactNode; count?: React.ReactNode }) {
  const [open, setOpen] = React.useState(false)
  return <details className="chat-inspector-section" open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary>{icon}<span>{title}</span>{count !== undefined ? <span className="chat-inspector-count">{count}</span> : null}<ChevronRight size={12} /></summary><div className="chat-inspector-section-content">{children}</div></details>
}
export interface ChatInspectorProps {
  conversationId: string
  workspacePath?: string
  api: ChatInspectorApi
  agents: SubagentSummary[]
  onOpenSubagent: (threadId: string) => void
  isStreaming?: boolean
  onOpenTarget: (target: string, kind: 'url' | 'file') => void | Promise<unknown>
  onOpenChanges?: () => void
  plan?: ActivePlanProgress | null
  backgroundTasks?: React.ReactNode
  sources?: readonly CitationSourceSnapshot[]
}
export function ChatInspector(props: ChatInspectorProps) {
  const { conversationId, api, workspacePath, agents } = props
  const { snapshot, loading, error, client } = useChatInspector(api, conversationId, workspacePath)
  const [expanded, setExpanded] = React.useState(false)
  const [adding, setAdding] = React.useState(false)
  const [kind, setKind] = React.useState<InspectorAttachmentKind>('pull_request')
  const [target, setTarget] = React.useState('')
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [options, setOptions] = React.useState(false)
  const openSubagent = props.onOpenSubagent
  const button = React.useRef<HTMLButtonElement>(null)
  const input = React.useRef<HTMLInputElement>(null)
  const restoreFocus = React.useRef(false)
  const close = () => { restoreFocus.current = true; setExpanded(false) }
  React.useEffect(() => {
    if (!expanded && restoreFocus.current) { restoreFocus.current = false; button.current?.focus() }
  }, [expanded])
  const wasStreaming = React.useRef(props.isStreaming)
  React.useEffect(() => {
    if (wasStreaming.current && !props.isStreaming) void client.refresh(true)
    wasStreaming.current = props.isStreaming
  }, [props.isStreaming, client])
  React.useEffect(() => subscribeChatInspectorOpen(conversationId, () => setExpanded(true)), [conversationId])
  React.useEffect(() => { if (adding) input.current?.focus() }, [adding])
  const perform = async (action: () => Promise<unknown>) => {
    setBusy(true); setActionError(null)
    try { await action() } catch (error) { setActionError(error instanceof Error ? error.message : 'Action failed.') } finally { setBusy(false) }
  }
  const openTarget = (target: string, kind: 'url' | 'file') => { void perform(() => Promise.resolve(props.onOpenTarget(target, kind))) }
  const active = agents.filter(agent => agent.status === 'running').length
  const primary = snapshot?.pullRequests.find(pr => pr.key === snapshot.primaryPullRequestKey)
  const attachments = snapshot?.attachments.filter(attachment => attachment.kind !== 'pull_request') ?? []
  const workspace = snapshot?.workspace
  const status = primary ? pullRequestStatusLabel(primary) : active ? `${active} subagents working` : snapshot?.workspace?.isWorktree ? 'Worktree' : 'Chat details'
  return <aside className="chat-inspector" data-expanded={expanded} aria-label="Chat details" onKeyDown={event => {
    if (event.key === 'Escape' && expanded) { event.stopPropagation(); close() }
  }}>
    <button ref={button} type="button" className="chat-inspector-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {primary ? <InspectorPrIcon pr={primary} /> : snapshot?.workspace?.isWorktree ? <CodexInspectorIcon name="worktree" /> : <Layers size={15} />}<span>{status}</span><ChevronDown size={13} />
    </button>
    <div className="chat-inspector-body">
      <div className="chat-inspector-heading">
        <span className="chat-inspector-workspace" title={workspace ? `${workspace.isWorktree ? 'Worktree' : 'Local'} · ${workspace.path}` : 'Chat details'}>
          {workspace?.isWorktree ? <CodexInspectorIcon name="worktree" /> : workspace ? <GitBranch size={14} /> : <Layers size={14} />}
          <span>{workspace ? workspace.branch ?? 'Detached HEAD' : 'Chat details'}</span>
        </span>
        <button type="button" aria-label="Chat detail options" aria-expanded={options} onClick={() => setOptions(!options)}><MoreHorizontal size={15} /></button>
        <button type="button" className="chat-inspector-close" aria-label="Close chat details" onClick={close}><X size={14} /></button>
      </div>
      {options ? <div className="chat-inspector-options">
        {workspace ? <div className="chat-inspector-path">{workspace.path}</div> : null}
        <button type="button" className="chat-inspector-row" aria-label="Refresh status" disabled={loading || busy} onClick={() => void client.refresh(true)}><RefreshCw size={13} /><span>Refresh status</span></button>
        <button type="button" className="chat-inspector-row" aria-label="Attach a resource" onClick={() => setAdding(!adding)}><Plus size={14} /><span>Attach a resource</span></button>
      </div> : null}
      {adding ? <form className="chat-inspector-attach" onSubmit={event => { event.preventDefault(); void perform(async () => { await client.mutate({ action: 'attach', kind, target }); setTarget(''); setAdding(false) }) }}>
        <label>Resource type<select value={kind} onChange={event => setKind(event.target.value as InspectorAttachmentKind)}><option value="pull_request">Pull request</option><option value="file">File</option><option value="worktree">Worktree</option><option value="link">Link / output</option></select></label>
        <label>{kind === 'file' || kind === 'worktree' ? 'Absolute path' : 'URL'}<input ref={input} value={target} onChange={event => setTarget(event.target.value)} required /></label>
        <button type="submit" disabled={busy || !target.trim()}>Attach</button>
      </form> : null}
      {actionError || error || snapshot?.error ? <p className="chat-inspector-notice" role="status">{actionError ?? error ?? snapshot?.error}</p> : null}
      {!snapshot && loading ? <p className="chat-inspector-notice">Loading chat details…</p> : null}
      {workspace ? <button type="button" className="chat-inspector-row chat-inspector-changes" disabled={!props.onOpenChanges} onClick={props.onOpenChanges}><FileDiff size={14} /><span>{workspace.changedFiles} changed files</span><small>+{workspace.additions} −{workspace.deletions}</small></button> : null}
      {snapshot?.pullRequests.map(pr => <Section key={pr.key} title={`PR #${pr.number}`} icon={<InspectorPrIcon pr={pr} />} count={<span title={pullRequestStatusLabel(pr)}>{pullRequestStatusLabel(pr)}</span>}>
          <button type="button" className="chat-inspector-row" aria-label={`Open PR #${pr.number}`} title={pr.url} onClick={() => openTarget(pr.url, 'url')}><span>{pr.title}</span><ExternalLink size={12} /></button>
          <div className="chat-inspector-pr-detail">Checks: {pr.checks} · Review: {pr.review}</div>
          {pr.headBranch ? <div className="chat-inspector-pr-detail">{pr.headBranch} → {pr.baseBranch}</div> : null}
          {pr.error ? <div className="chat-inspector-notice">{pr.error}</div> : null}
          <div className="chat-inspector-pr-actions">{snapshot.pullRequests.length > 1 ? <button type="button" disabled={busy || pr.key === snapshot.primaryPullRequestKey} onClick={() => void perform(() => client.mutate({ action: 'primary', key: pr.key }))}>{pr.key === snapshot.primaryPullRequestKey ? 'Primary PR' : 'Show in tab'}</button> : null}<span>{pr.fetchedAt ? `Updated ${new Date(pr.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Not yet fetched'}</span>
            {snapshot.attachments.filter(attachment => attachment.kind === 'pull_request' && parsePullRequestUrl(attachment.target)?.key === pr.key).map(attachment => <button type="button" key={attachment.key} aria-label={`Detach PR #${pr.number}`} title="Detach reference only" disabled={busy} onClick={() => void perform(() => client.mutate({ action: 'detach', kind: attachment.kind, key: attachment.key }))}><X size={12} /></button>)}
          </div>
      </Section>)}
      {agents.length ? <Section title="Subagents" icon={<Users size={14} />} count={active ? `${active} working` : agents.length}>{agents.map(agent => <button type="button" key={agent.threadId} className="chat-inspector-row" onClick={() => openSubagent(agent.threadId)}><i className="chat-inspector-agent-dot" data-status={agent.status} /><span>{agent.name}</span><small>{agent.status}</small><ChevronRight size={12} /></button>)}</Section> : null}
      {props.plan ? <Section title="Plan" icon={<ListChecks size={14} />} count={`${props.plan.completedCount}/${props.plan.steps.length}`}><ol className="chat-inspector-plan">{props.plan.steps.map(step => <li key={step.id} data-status={step.status}>{step.content}</li>)}</ol></Section> : null}
      {props.backgroundTasks ? <Section title="Background activity" icon={<Terminal size={14} />}>{props.backgroundTasks}</Section> : null}
      {props.sources?.length ? <Section title="Sources" icon={<ExternalLink size={14} />} count={props.sources.length}>{props.sources.map(source => <button type="button" className="chat-inspector-row" key={source.sourceId} title={source.canonicalUrl} onClick={() => openTarget(source.canonicalUrl, 'url')}><span>{source.title || source.canonicalUrl}</span><ExternalLink size={12} /></button>)}</Section> : null}
      {attachments.length ? <Section title="Attachments" icon={<Paperclip size={14} />} count={attachments.length}>{attachments.map(attachment => <div className="chat-inspector-row" key={`${attachment.kind}:${attachment.key}`}>
        <button type="button" className="chat-inspector-attachment-link" title={attachment.target} onClick={() => openTarget(attachment.target, attachment.kind === 'file' || attachment.kind === 'worktree' ? 'file' : 'url')}>{attachment.label}</button>
        <button type="button" aria-label={`Detach ${attachment.label}`} title="Detach reference only" disabled={busy} onClick={() => void perform(() => client.mutate({ action: 'detach', kind: attachment.kind, key: attachment.key }))}><X size={12} /></button>
      </div>)}</Section> : null}
      {snapshot && !snapshot.workspace && !agents.length && !snapshot.attachments.length ? <p className="chat-inspector-notice">Attach a PR, file, worktree or link to keep it with this chat.</p> : null}
    </div>
  </aside>
}
