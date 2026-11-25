import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { getSubagentMessages, listSubagents, type HookCallback, type SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { RuntimeAgentCanonicalEventInput } from '../agent-runtime/extensions/types.ts'
import { cancelPermissionsForRequest, resolvePermissionReply } from '../agent-runtime/permission-router.ts'
import { registerSubagentPermissionRoute, type SubagentMessageRequest, type SubagentMessageRun } from '../chat/subagent-store.ts'
import { claudeSubagentRunIdentity, createClaudeSubagentProjection, parseClaudeSubagentId } from './subagent-tracker.ts'
import { ClaudeCodeCanonicalEventNormalizer } from './claude-code-canonical-events.ts'

/** SDK parsing, but an explicit read-only native home; never mutate process.env to select a user's session. */
export function claudeChildHistory(home: string) {
  const safeKey = (key: string) => key !== '.' && key !== '..' && /^[^/\\]+$/.test(key)
  const inside = (root: string, file: string) => file.startsWith(`${root}${path.sep}`)
  const projects = path.resolve(home, 'projects')
  const checkedRoot = async (projectKey: string, sessionId: string) => {
    if (!safeKey(projectKey) || !/^[a-zA-Z0-9-]+$/.test(sessionId)) return null
    const root = path.resolve(projects, projectKey, sessionId)
    if (!inside(projects, root)) return null
    try {
      const [realProjects, actual] = await Promise.all([realpath(projects), realpath(root)])
      return inside(realProjects, actual) ? { root, actual } : null
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
  }
  const sessionStore: import('@anthropic-ai/claude-agent-sdk').SessionStore = {
    async append() { throw new Error('Child receipt reader is read-only.') },
    async load(key) {
      const checked = await checkedRoot(key.projectKey, key.sessionId)
      if (!checked || !key.subpath || !/^subagents\/(?:[a-zA-Z0-9_-]+\/)*agent-[a-zA-Z0-9_-]+$/.test(key.subpath)) return null
      const file = path.resolve(checked.root, `${key.subpath}.jsonl`)
      let handle: Awaited<ReturnType<typeof open>> | undefined
      try {
        if (!inside(checked.root, file) || !inside(checked.actual, await realpath(path.dirname(file)))) return null
        handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
        const metadata = await handle.stat()
        if (!metadata.isFile() || metadata.size > 4_000_000) throw new Error('Child transcript exceeds the receipt verification limit.')
        const content = await handle.readFile('utf8')
        // A trailing in-flight line is not a durable receipt.
        return content.slice(0, content.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map(line => JSON.parse(line))
      } catch (error) {
        if (['ENOENT', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return null
        throw error
      } finally { await handle?.close() }
    },
    async listSubkeys(key) {
      const checked = await checkedRoot(key.projectKey, key.sessionId)
      if (!checked) return []
      const { root, actual } = checked
      const keys: string[] = []
      const visit = async (relative: string, depth: number) => {
        if (depth > 8 || keys.length > 1000) throw new Error('Child transcript tree exceeds the receipt verification limit.')
        const resolved = await realpath(path.join(root, relative)).catch(() => '')
        if (!inside(actual, resolved)) return
        const entries = await readdir(path.join(root, relative), { withFileTypes: true }).catch(error => {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
          throw error
        })
        for (const entry of entries) {
          if (entry.isDirectory()) await visit(`${relative}/${entry.name}`, depth + 1)
          else if (entry.isFile() && /^agent-[a-zA-Z0-9_-]+\.jsonl$/.test(entry.name)) keys.push(`${relative}/${entry.name.slice(0, -6)}`)
        }
      }
      await visit('subagents', 0)
      return keys
    },
  }
  return {
    listSubagents: ((id, options) => listSubagents(id, { ...options, sessionStore })) as typeof listSubagents,
    getSubagentMessages: ((id, agentId, options) => getSubagentMessages(id, agentId, { ...options, sessionStore })) as typeof getSubagentMessages,
  }
}

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}
export const claudeChildInput = (request: SubagentMessageRequest) => `${request.text}\n\n<radius-child-message-id>${createHash('sha256').update(request.clientMessageId).digest('hex')}</radius-child-message-id>`

/** Pinned 0.3.330 resumes completed agents via SendMessage({to: agentId, message}), not Agent.resume. */
export class ClaudeSubagentMessageTurn {
  readonly requestId = `claude-child-message-${randomUUID()}`
  readonly normalizer = new ClaudeCodeCanonicalEventNormalizer(this.requestId, false)
  private readonly projection
  private readonly priorRuns
  private readonly pendingPermissions = new Map<string, RuntimeAgentCanonicalEventInput>()
  private readonly unregister
  private toolUseId?: string
  private launched = false
  private verified = false
  private parentDone = false
  private childDone = false
  private nativeRunId?: string
  private finished = false
  private complete!: () => void
  private fail!: (error: Error) => void
  readonly done: Promise<void>
  readonly child
  get name(): string { return this.run.detail.name }

  constructor(readonly request: SubagentMessageRequest, private readonly run: SubagentMessageRun,
    private readonly cwd: string, private readonly sdk = { listSubagents, getSubagentMessages }) {
    const child = parseClaudeSubagentId(request.threadId)
    if (!child) throw new Error('Invalid native Claude child identity.')
    this.child = child
    this.priorRuns = run.detail.runs
    this.projection = createClaudeSubagentProjection(request.threadId, this.requestId, cwd)
    this.done = new Promise((resolve, reject) => { this.complete = resolve; this.fail = reject })
    // A transport can close before the caller starts awaiting completion.
    void this.done.catch(() => {})
    this.unregister = registerSubagentPermissionRoute(this.requestId, request.conversationId, payload => {
      const event = this.pendingPermissions.get(payload.permissionId)
      if (!event || !resolvePermissionReply(payload)) return false
      this.pendingPermissions.delete(payload.permissionId)
      this.emit([{ ...event, kind: 'permission.resolved', status: 'completed', payload: { ...event.payload, ...payload } },
        { ...event, kind: 'tool.completed', status: payload.decision === 'deny' ? 'cancelled' : 'completed',
          payload: { ...event.payload, label: payload.decision === 'deny' ? 'Permission denied' : 'Permission approved' } }])
      return true
    })
  }

  async verifyOwner(parentId: string): Promise<void> {
    if (!this.child || this.child.sessionId !== parentId
      || !(await this.sdk.listSubagents(parentId, { dir: this.cwd })).includes(this.child.agentId)) {
      throw new Error('This child does not belong to the parent session.')
    }
  }

  /** Receipt comes from the SDK's persisted child transcript, not a launch notification or a queue push. */
  async reconcile(): Promise<boolean> {
    for (let offset = 0; offset < 10_000; offset += 100) {
      const messages = await this.sdk.getSubagentMessages(this.child.sessionId, this.child.agentId, { dir: this.cwd, offset, limit: 100 })
      for (const message of messages) {
        const body = record(message.message).content
        const texts = typeof body === 'string' ? [body] : Array.isArray(body)
          ? body.filter(block => record(block).type === 'text').map(block => record(block).text).filter((text): text is string => typeof text === 'string') : []
        // SendMessage wraps delivered text in a native teammate-message envelope.
        if (message.type === 'user' && texts.some(text => text === claudeChildInput(this.request)
          || /^<teammate-message(?:\s+[^>]*)?>\s*([\s\S]*?)\s*<\/teammate-message>$/.exec(text)?.[1] === claudeChildInput(this.request))) {
          this.verified = true
          this.run.accept(this.priorRuns.length)
          return true
        }
      }
      if (messages.length < 100) return false
    }
    throw new Error('Child history is too large to verify delivery safely.')
  }

  readonly preToolUse: HookCallback = async input => {
    if (input.hook_event_name !== 'PreToolUse') return {}
    const deny = (reason: string) => ({ hookSpecificOutput: {
      hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: reason,
    } })
    if (input.session_id !== this.child.sessionId) return deny('Wrong parent session for this child message.')
    if (input.agent_id) {
      if (input.agent_id !== this.child.agentId) return deny('Only the selected existing child may act on this message.')
      if (/^mcp__radius_(browser|workspace)__/.test(input.tool_name)) return deny('Parent browser attachments and workspace moves are unavailable from a scoped child chat.')
      if (input.tool_name === 'ExitPlanMode') return deny('Plan-mode changes must be made in the parent chat.')
      if (input.tool_name === 'Agent' || input.tool_name === 'Task') return deny('Nested delegation is unavailable in a scoped child conversation.')
      if (input.tool_name === 'SendMessage') return deny('Cross-agent messages must be sent from the parent chat.')
      // No allow decision: native permission policy and canUseTool still apply.
      return {}
    }
    const args = record(input.tool_input)
    if (this.launched || input.tool_name !== 'SendMessage' || args.to !== this.child.agentId) {
      return deny('This turn may only SendMessage to the exact selected child id; parent tools and new agents are not allowed.')
    }
    this.launched = true
    this.toolUseId = input.tool_use_id
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: {
      to: this.child.agentId, message: claudeChildInput(this.request),
    } } }
  }

  prompt(): string {
    return `Use SendMessage with to=${JSON.stringify(this.child.agentId)} and message containing the follow-up below. This is the existing agent's immutable id, not a name. SendMessage resumes it with its existing context. Do not call Agent, create a new agent, perform its task, or send any other message. After sending, stop:\n${claudeChildInput(this.request)}`
  }

  emit(events: RuntimeAgentCanonicalEventInput[]): void {
    const projected = events.map(original => {
      // Approval cards have their own item identity. Native tool-start frames
      // may precede or follow canUseTool, and must not erase a pending card.
      // A bare Bash card otherwise hits the commandless-Bash display filter.
      const event = original.kind === 'permission.requested' ? { ...original, payload: { ...original.payload,
        toolId: `child-approval-${original.payload?.permissionId}`, toolName: 'ClaudeSubagentPermission',
      } } : original
      if (event.kind === 'permission.requested' && typeof event.payload?.permissionId === 'string') this.pendingPermissions.set(event.payload.permissionId, event)
      return event
    })
    this.projection.apply(projected)
    this.save()
  }
  private save(): void {
    this.run.detail.runs = [...this.priorRuns, this.projection.run(this.priorRuns.length, claudeSubagentRunIdentity(this.nativeRunId, this.toolUseId))]
    this.run.save()
  }
  async observe(message: SDKMessage): Promise<void> {
    if (this.finished) return
    const m = record(message)
    if (m.session_id && m.session_id !== this.child.sessionId) throw new Error('Claude returned a different parent session; no child message was accepted.')
    // Pinned SDK keeps task_id stable across resumes and changes run_id.
    // Identity authority is the resume gate + persisted agent transcript, not
    // a task notification (which can also describe a shell/workflow).
    if (this.launched && message.type === 'system' && message.subtype === 'task_started' && message.task_id === this.child.agentId) {
      this.nativeRunId = message.run_id
      this.run.detail.status = 'running'
      if (!this.verified) await this.reconcile()
      this.save()
    }
    const addressed = m.agent_id === this.child.agentId || !!this.toolUseId && m.parent_tool_use_id === this.toolUseId
    if (addressed && m.agent_id && m.agent_id !== this.child.agentId) throw new Error('Claude child identity did not match the selected agent.')
    if (addressed) {
      if (!this.verified) await this.reconcile()
      this.run.detail.status = 'running'
      this.projection.ingest(message)
      this.save()
    }
    if (this.launched && message.type === 'system' && message.subtype === 'task_notification' && message.task_id === this.child.agentId
      && (!this.nativeRunId || !message.run_id || this.nativeRunId === message.run_id)) {
      this.childDone = true
      this.run.detail.status = message.status === 'failed' ? 'failed' : message.status === 'stopped' ? 'interrupted' : 'completed'
    }
    if (message.type === 'result') {
      this.parentDone = true
      if (!this.verified) await this.reconcile()
      if (message.is_error) throw new Error('Claude failed while delivering the child follow-up.')
      if (!this.launched && !this.verified) throw new Error('Claude did not durably deliver this message to the selected child. Your draft has been retained.')
    }
    // Resumed agents are background tasks even with run_in_background:false.
    // A parent result must not release the lease while the child is running.
    if (this.parentDone && this.childDone) {
      if (!this.verified && !await this.reconcile()) throw new Error('Claude did not confirm durable child input. Your draft has been retained.')
      this.projection.finish(this.run.detail.status)
      this.save()
      this.finished = true
      this.complete()
    }
  }
  reject(error: Error): void { this.finished = true; this.fail(error) }
  close(): void {
    this.unregister()
    try {
      if (this.pendingPermissions.size) this.emit([...this.pendingPermissions.values()].map(event => ({ ...event, kind: 'permission.cancelled', status: 'cancelled' })))
    } finally { this.pendingPermissions.clear(); cancelPermissionsForRequest(this.requestId) }
  }
}
