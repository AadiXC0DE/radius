import { randomUUID } from 'node:crypto'
import {
  query,
  type ModelInfo,
  type Options,
  type PermissionMode,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'

import { resolveBundledClaudeCodePath } from './binary.ts'
import { createRemoteClaudeSpawner, type ClaudeCodeRemoteSpawnConfig } from './remote-spawn.ts'
import { redactHarnessLogText } from '@main/lib/agent-runtime/harness-debug-log.ts'
import type { TurnRuntimeDiagnostic } from '../observability/agent-turn-diagnostics'
import { withClaudeTurnDiagnostics } from './turn-diagnostics'

export interface ClaudeCodeUserInputImage {
  mimeType: string
  data: string
}

export type ClaudeCodeUserMessagePriority = NonNullable<SDKUserMessage['priority']>

/**
 * An unbounded async iterable of user messages that stays open until `end()` so
 * the Claude Agent SDK stays in streaming-input mode (required for steering and
 * `interrupt()`).
 */
class ClaudeCodeInputStream implements AsyncIterable<SDKUserMessage> {
  private readonly queue: SDKUserMessage[] = []
  private pendingResolve: ((result: IteratorResult<SDKUserMessage>) => void) | null = null
  private ended = false

  push(message: SDKUserMessage): boolean {
    if (this.ended) return false
    if (this.pendingResolve) {
      const resolve = this.pendingResolve
      this.pendingResolve = null
      resolve({ value: message, done: false })
      return true
    }
    this.queue.push(message)
    return true
  }

  end(): void {
    this.ended = true
    if (this.pendingResolve) {
      const resolve = this.pendingResolve
      this.pendingResolve = null
      resolve({ value: undefined, done: true })
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: (): Promise<IteratorResult<SDKUserMessage>> => {
        if (this.queue.length > 0) {
          return Promise.resolve({ value: this.queue.shift() as SDKUserMessage, done: false })
        }
        if (this.ended) {
          return Promise.resolve({ value: undefined, done: true })
        }
        return new Promise((resolve) => {
          this.pendingResolve = resolve
        })
      },
    }
  }
}

export function claudeCodeUserMessage(
  text: string,
  images: readonly ClaudeCodeUserInputImage[] = [],
  priority?: ClaudeCodeUserMessagePriority,
  uuid: string = randomUUID(),
): SDKUserMessage {
  const content: Array<Record<string, unknown>> = []
  if (text.trim()) content.push({ type: 'text', text })
  for (const image of images) {
    if (!image.data || !image.mimeType) continue
    content.push({
      type: 'image',
      source: { type: 'base64', media_type: image.mimeType, data: image.data },
    })
  }
  return {
    type: 'user',
    // This boundary carries Radius composer submissions/steers, not tool or
    // background-task messages. The CLI requires explicit human provenance
    // to fold priority-now inputs into an active turn without interrupting it.
    origin: { kind: 'human' },
    uuid: uuid as SDKUserMessage['uuid'],
    message: {
      role: 'user',
      content: content.length > 0 ? (content as never) : (text as never),
    },
    parent_tool_use_id: null,
    ...(priority ? { priority } : {}),
  }
}

export interface ClaudeCodeSdkClientOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  executablePath?: string
  /** SPIKE: run the Claude Code process on another Mac over ssh (see remote-spawn.ts). */
  remote?: ClaudeCodeRemoteSpawnConfig
  /** Options mapped from Radius runtime state (model, permissionMode, mcpServers, canUseTool, ...). */
  sdkOptions: Options
  reportDiagnostic?: (signal: TurnRuntimeDiagnostic) => void
}

/**
 * Thin wrapper over the Claude Agent SDK `query()` that mirrors the codex
 * app-server client: a persistent streaming session with steering and interrupt.
 */
export class ClaudeCodeSdkClient {
  private readonly input = new ClaudeCodeInputStream()
  private query: Query | null = null
  private closed = false

  constructor(private readonly options: ClaudeCodeSdkClientOptions) {}

  /** Start the query and return the async iterator of SDK messages. */
  start(): AsyncGenerator<SDKMessage, void> {
    if (this.query) return this.query
    const executablePath = this.options.executablePath ?? resolveBundledClaudeCodePath()
    const sdkOptions: Options = {
      ...this.options.sdkOptions,
      ...(this.options.cwd ? { cwd: this.options.cwd } : {}),
      ...(this.options.env ? { env: this.options.env } : {}),
      ...(executablePath ? { pathToClaudeCodeExecutable: executablePath } : {}),
      ...(this.options.remote
        ? {
            spawnClaudeCodeProcess: createRemoteClaudeSpawner(this.options.remote, {
              onStderr: (line) => console.warn('[claude-code:remote]', redactHarnessLogText(line)),
              onDropped: (folders) => console.warn('[claude-code:remote] local folders not passed on:', folders.join(', ')),
            }),
          }
        : {}),
      // RADIUS_CLAUDE_CODE_DEBUG=1 surfaces the CLI's --debug stream in the main
      // process log — the only visibility into background-task internals
      // (subagent scheduling, API retries) the SDK offers.
      ...(process.env.RADIUS_CLAUDE_CODE_DEBUG
        ? {
            debug: true,
            stderr: (data: string) => {
              const line = data.trimEnd()
              if (line) console.warn('[claude-code:cli]', redactHarnessLogText(line))
            },
          }
        : {}),
    }
    this.query = query({ prompt: this.input, options: this.options.reportDiagnostic
      ? withClaudeTurnDiagnostics(sdkOptions, this.options.reportDiagnostic)
      : sdkOptions })
    return this.query
  }

  /** Push a user message (initial turn input or mid-turn steering). */
  sendUserMessage(
    text: string,
    images: readonly ClaudeCodeUserInputImage[] = [],
    priority?: ClaudeCodeUserMessagePriority,
    uuid?: string,
  ): boolean {
    if (this.closed) return false
    if (!text.trim() && images.length === 0) return false
    return this.input.push(claudeCodeUserMessage(text, images, priority, uuid))
  }

  async interrupt(): Promise<void> {
    try {
      await this.query?.interrupt()
    } catch {
      // Interrupt is best-effort; close() still tears the session down.
    }
  }

  /** Stop one background task; the SDK answers with a 'stopped' task_notification. */
  async stopTask(taskId: string): Promise<void> {
    if (this.closed) return
    try {
      await this.query?.stopTask(taskId)
    } catch {
      // Best-effort: the task may have already settled or the process died.
    }
  }

  /** Switch the model on the live session; applies from the next turn. */
  async setModel(model: string): Promise<void> {
    if (this.closed) return
    await this.query?.setModel(model)
  }

  /** Toggle plan/default permission handling on the live session. */
  async setPermissionMode(mode: PermissionMode): Promise<void> {
    if (this.closed) return
    await this.query?.setPermissionMode(mode)
  }

  /** Merge flag-layer settings (fastMode, effortLevel, ...) on the live session. */
  async applyFlagSettings(settings: Record<string, unknown>): Promise<void> {
    if (this.closed) return
    await this.query?.applyFlagSettings(settings as never)
  }

  /** Models resolved by the active Claude CLI provider and settings. */
  async supportedModels(): Promise<ModelInfo[]> {
    this.start()
    const activeQuery = this.query
    if (!activeQuery) throw new Error('Claude Code query did not start.')
    return await activeQuery.supportedModels()
  }

  /** True once close() ended the input stream (the pump is draining or done). */
  isClosed(): boolean {
    return this.closed
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.input.end()
    this.query?.close()
  }
}
