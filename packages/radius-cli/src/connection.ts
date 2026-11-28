import { createConnection, type Socket } from 'node:net'

import { RadiusCliError } from './client.js'
import type {
  RadiusAutomationInstanceDescriptor,
  RadiusAutomationRequest,
  RadiusAutomationResponse,
} from './protocol.js'

type Pending = {
  reject: (error: Error) => void
  resolve: (value: unknown) => void
  timer: ReturnType<typeof setTimeout>
}

/**
 * One long-lived automation socket carrying many requests, matched to their
 * answers by id. `radius mcp` holds one for its whole life: Radius ties the
 * MCP client's browser session to this socket and releases it when it closes.
 */
export class AutomationConnection {
  private readonly pending = new Map<string, Pending>()
  private buffer = ''
  private nextId = 1
  private closed = false
  private readonly closeListeners = new Set<() => void>()

  private constructor(
    private readonly socket: Socket,
    private readonly instance: RadiusAutomationInstanceDescriptor,
  ) {
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => this.onData(chunk))
    socket.on('error', () => this.onClose())
    socket.on('close', () => this.onClose())
  }

  static open(instance: RadiusAutomationInstanceDescriptor, timeoutMs = 10_000): Promise<AutomationConnection> {
    return new Promise((resolve, reject) => {
      const socket = createConnection(instance.endpoint)
      const timer = setTimeout(() => {
        socket.destroy()
        reject(new RadiusCliError('COMMAND_TIMEOUT', `Could not reach Radius within ${timeoutMs}ms`))
      }, timeoutMs)
      socket.once('error', (error) => {
        clearTimeout(timer)
        reject(new RadiusCliError('RADIUS_NOT_RUNNING', error.message))
      })
      socket.once('connect', () => {
        clearTimeout(timer)
        resolve(new AutomationConnection(socket, instance))
      })
    })
  }

  get isClosed(): boolean {
    return this.closed
  }

  onClosed(listener: () => void): () => void {
    this.closeListeners.add(listener)
    return () => { this.closeListeners.delete(listener) }
  }

  request(method: RadiusAutomationRequest['method'], params: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    if (this.closed) return Promise.reject(new RadiusCliError('RADIUS_NOT_RUNNING', 'The connection to Radius closed'))
    const id = `mcp-${process.pid}-${this.nextId++}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new RadiusCliError('COMMAND_TIMEOUT', `Radius did not answer within ${Math.round(timeoutMs / 1000)}s`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      const request: RadiusAutomationRequest = { id, method, params, token: this.instance.token }
      this.socket.write(`${JSON.stringify(request)}\n`)
    })
  }

  close(): void {
    this.socket.destroy()
    this.onClose()
  }

  private onData(chunk: string): void {
    this.buffer += chunk
    for (;;) {
      const newline = this.buffer.indexOf('\n')
      if (newline < 0) return
      const raw = this.buffer.slice(0, newline)
      this.buffer = this.buffer.slice(newline + 1)
      if (!raw) continue
      let response: RadiusAutomationResponse
      try {
        response = JSON.parse(raw) as RadiusAutomationResponse
      } catch {
        continue
      }
      const pending = this.pending.get(response.id)
      if (!pending) continue
      this.pending.delete(response.id)
      clearTimeout(pending.timer)
      if (response.ok) pending.resolve(response.value)
      else pending.reject(new RadiusCliError(response.error.code, response.error.message, response.error.details))
    }
  }

  private onClose(): void {
    if (this.closed) return
    this.closed = true
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new RadiusCliError('RADIUS_NOT_RUNNING', 'The connection to Radius closed'))
    }
    this.pending.clear()
    for (const listener of this.closeListeners) listener()
  }
}
