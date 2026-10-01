import { logFirstTurnTiming } from '@main/lib/agent-runtime/first-turn-timing.ts'
import { EventEmitter } from 'node:events'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import readline from 'node:readline'

import {
  ensureCodexAppServerCommand,
} from './binary.ts'

export type JsonRpcId = string | number

export interface CodexJsonRpcMessage {
  id?: JsonRpcId
  method?: string
  params?: unknown
  result?: unknown
  error?: {
    code?: number
    message?: string
    data?: unknown
  }
}

export interface CodexAppServerClientOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  command?: string
}

export interface CodexAppServerClientEvents {
  notification: [message: CodexJsonRpcMessage]
  stderr: [line: string]
  exit: [code: number | null, signal: NodeJS.Signals | null]
  error: [error: Error]
}

type PendingRequest = {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

type ServerRequestHandler = (params: unknown, message: CodexJsonRpcMessage) => Promise<unknown> | unknown

function errorFromRpc(message: string, error?: CodexJsonRpcMessage['error']): Error {
  const suffix = error?.message ? `: ${error.message}` : ''
  const result = new Error(`${message}${suffix}`)
  if (error?.code !== undefined) Reflect.set(result, 'code', error.code)
  if (error?.data !== undefined) Reflect.set(result, 'data', error.data)
  return result
}

export {
  codexVendorTriple,
  ensureCodexAppServerCommand,
  requireCodexAppServerCommand,
  resolveBundledCodexPath,
  resolveCodexAppServerCommand,
} from './binary.ts'

export class CodexAppServerClient extends EventEmitter<CodexAppServerClientEvents> {
  private readonly options: CodexAppServerClientOptions
  private child: ChildProcessWithoutNullStreams | null = null
  private nextId = 1
  private readonly pending = new Map<JsonRpcId, PendingRequest>()
  private readonly serverRequestHandlers = new Map<string, ServerRequestHandler>()
  private closed = false

  constructor(options: CodexAppServerClientOptions = {}) {
    super()
    this.options = options
  }

  async start(): Promise<void> {
    if (this.child) return
    const env = this.options.env ?? process.env
    const commandResolveStartedAt = Date.now()
    const command = this.options.command ?? await ensureCodexAppServerCommand()
    logFirstTurnTiming('codex-app-server', 'command-resolved', {
      ms: Date.now() - commandResolveStartedAt,
      explicitCommand: Boolean(this.options.command),
    })
    // Radius does not yet surface Codex's hosted image-generation item. Leaving the
    // stable-by-default tool enabled also makes Azure OpenAI reject every turn
    // unless an image deployment is supplied through its provider-specific
    // header, even for ordinary coding prompts.
    const child = spawn(command, [
      'app-server',
      '--stdio',
      '--disable',
      'image_generation',
      '--enable',
      'apply_patch_streaming_events',
    ], {
      cwd: this.options.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.child = child
    this.closed = false
    logFirstTurnTiming('codex-app-server', 'spawned', { childPid: child.pid ?? null, rustLog: env.RUST_LOG ?? null })

    child.once('error', (error) => {
      this.failAll(error)
      this.emit('error', error)
    })
    child.once('exit', (code, signal) => {
      this.closed = true
      this.failAll(new Error(`Codex app-server exited${code === null ? '' : ` with code ${code}`}${signal ? ` (${signal})` : ''}.`))
      this.emit('exit', code, signal)
    })

    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      this.handleLine(line)
    })
    readline.createInterface({ input: child.stderr }).on('line', (line) => {
      this.emit('stderr', line)
    })
  }

  async initialize(version = '0.1.0'): Promise<unknown> {
    await this.start()
    const result = await this.request('initialize', {
      clientInfo: {
        name: 'radius_pi_codex_bridge',
        title: 'Radius Pi Codex Bridge',
        version,
      },
      capabilities: {
        experimentalApi: true,
        mcpServerOpenaiFormElicitation: true,
      },
    })
    this.notify('initialized', {})
    return result
  }

  onServerRequest(method: string, handler: ServerRequestHandler): void {
    this.serverRequestHandlers.set(method, handler)
  }

  async request<T = unknown>(method: string, params?: unknown): Promise<T> {
    await this.start()
    if (this.closed) throw new Error('Codex app-server is closed.')
    const child = this.child
    if (!child || !child.stdin.writable) throw new Error('Codex app-server stdin is not writable.')
    const id = this.nextId++
    const message = params === undefined ? { id, method } : { id, method, params }
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        method,
        resolve: (value) => resolve(value as T),
        reject,
      })
      child.stdin.write(`${JSON.stringify(message)}\n`, (error) => {
        if (!error) return
        this.pending.delete(id)
        reject(error)
      })
    })
  }

  notify(method: string, params?: unknown): void {
    const child = this.child
    if (!child || !child.stdin.writable || this.closed) return
    const message = params === undefined ? { method } : { method, params }
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  respond(id: JsonRpcId, result: unknown): void {
    this.write({ id, result })
  }

  respondError(id: JsonRpcId, message: string, code = -32000, data?: unknown): void {
    this.write({ id, error: { code, message, ...(data === undefined ? {} : { data }) } })
  }

  close(): void {
    this.closed = true
    const child = this.child
    this.child = null
    if (!child) return
    child.stdin.destroy()
    if (!child.killed) child.kill()
  }

  private write(message: CodexJsonRpcMessage): void {
    const child = this.child
    if (!child || !child.stdin.writable || this.closed) return
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private handleLine(line: string): void {
    const trimmed = line.trim()
    if (!trimmed) return
    let message: CodexJsonRpcMessage
    try {
      message = JSON.parse(trimmed) as CodexJsonRpcMessage
    } catch {
      this.emit('stderr', trimmed)
      return
    }

    if (message.id !== undefined && (message.result !== undefined || message.error !== undefined)) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(errorFromRpc(`Codex request ${pending.method} failed`, message.error))
      else pending.resolve(message.result)
      return
    }

    if (message.id !== undefined && typeof message.method === 'string') {
      void this.handleServerRequest(message)
      return
    }

    this.emit('notification', message)
  }

  private async handleServerRequest(message: CodexJsonRpcMessage): Promise<void> {
    const id = message.id
    const method = message.method
    if (id === undefined || !method) return
    const handler = this.serverRequestHandlers.get(method)
    if (!handler) {
      this.respondError(id, `Unsupported Codex app-server request: ${method}`, -32601)
      return
    }
    try {
      const result = await handler(message.params, message)
      this.respond(id, result ?? {})
    } catch (error) {
      this.respondError(
        id,
        error instanceof Error ? error.message : String(error),
      )
    }
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.reject(error)
    }
    this.pending.clear()
  }
}
