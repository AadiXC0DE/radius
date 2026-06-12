import { randomBytes, randomUUID } from 'node:crypto'

import WebSocket, { WebSocketServer, type RawData } from 'ws'

// Track B relay: a localhost WebSocket server that pairs Sol's agent with the "Sol Bridge" Figma
// plugin. The plugin's UI iframe connects in (ws://127.0.0.1:<port>/?token=…); the agent calls
// `figmaBridgeRelay.run(code)` which forwards `{ type:'run', id, code }` to the plugin sandbox and
// resolves when the plugin posts back `{ type:'result', id, ok, result|error }`.
//
// Security model mirrors the remote-driver: bound to 127.0.0.1 only, bearer-token gated, token kept
// in a 0600 discovery file (see register-figma-bridge-feature.ts). Arbitrary Plugin-API code runs in
// the user's open Figma editor, so the token gate matters — but the editor is the user's own session
// (no OAuth/PAT), same philosophy as the cookie skill, one layer deeper.

export const DEFAULT_FIGMA_BRIDGE_PORT = 3927

export type FigmaBridgeRunResult = {
  ok: boolean
  result?: unknown
  error?: string
}

type PendingRun = {
  resolve: (value: FigmaBridgeRunResult) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

type FigmaBridgeStartOptions = {
  port?: number
  token?: string
  requireToken?: boolean
}

type PluginConnectionInfo = {
  editor?: string
  connectedAt: number
}

const RUN_DEFAULT_TIMEOUT_MS = 30_000
const RUN_MAX_TIMEOUT_MS = 120_000

class FigmaBridgeRelay {
  private server: WebSocketServer | null = null
  private plugin: WebSocket | null = null
  private pluginInfo: PluginConnectionInfo | null = null
  private token: string | null = null
  private requireToken = true
  private port = DEFAULT_FIGMA_BRIDGE_PORT
  private starting: Promise<{ port: number; token: string }> | null = null
  private readonly pending = new Map<string, PendingRun>()

  isStarted(): boolean {
    return this.server !== null
  }

  isPluginConnected(): boolean {
    return this.plugin !== null && this.plugin.readyState === WebSocket.OPEN
  }

  status(): { started: boolean; connected: boolean; port: number; editor?: string } {
    return {
      started: this.isStarted(),
      connected: this.isPluginConnected(),
      port: this.port,
      editor: this.pluginInfo?.editor,
    }
  }

  async start(options: FigmaBridgeStartOptions = {}): Promise<{ port: number; token: string }> {
    if (this.server && this.token) return { port: this.port, token: this.token }
    if (this.starting) return this.starting

    this.port = options.port ?? DEFAULT_FIGMA_BRIDGE_PORT
    this.token = options.token ?? `${randomUUID()}-${randomBytes(12).toString('hex')}`
    this.requireToken = options.requireToken ?? true

    this.starting = new Promise<{ port: number; token: string }>((resolve, reject) => {
      const server = new WebSocketServer({
        host: '127.0.0.1',
        port: this.port,
        // Reject at the handshake (never completes the upgrade) when the bearer token is wrong.
        verifyClient: (info, done) => {
          if (!this.requireToken) return done(true)
          let provided: string | null = null
          try {
            provided = new URL(info.req.url ?? '/', 'http://127.0.0.1').searchParams.get('token')
          } catch {
            provided = null
          }
          if (provided && provided === this.token) return done(true)
          done(false, 401, 'unauthorized')
        },
      })
      server.once('error', (error) => {
        this.starting = null
        reject(error)
      })
      server.once('listening', () => {
        this.server = server
        const address = server.address()
        if (address && typeof address === 'object') this.port = address.port
        resolve({ port: this.port, token: this.token as string })
      })
      server.on('connection', (socket) => this.onConnection(socket))
    }).finally(() => {
      this.starting = null
    })

    return this.starting
  }

  private onConnection(socket: WebSocket): void {
    // One plugin at a time — newest connection wins; drop the old one.
    if (this.plugin && this.plugin !== socket) {
      try {
        this.plugin.close(4000, 'superseded')
      } catch {
        /* noop */
      }
    }
    this.plugin = socket
    this.pluginInfo = { connectedAt: Date.now() }

    socket.on('message', (data: RawData) => this.onPluginMessage(data))
    socket.on('close', () => {
      if (this.plugin === socket) {
        this.plugin = null
        this.pluginInfo = null
        this.rejectAllPending(new Error('Figma bridge plugin disconnected before the call returned.'))
      }
    })
    socket.on('error', () => {
      /* close handler does the cleanup */
    })
  }

  private onPluginMessage(data: RawData): void {
    let message: Record<string, unknown>
    try {
      message = JSON.parse(data.toString())
    } catch {
      return
    }
    if (!message || typeof message !== 'object') return

    if (message.type === 'hello') {
      if (this.pluginInfo) this.pluginInfo.editor = typeof message.editor === 'string' ? message.editor : undefined
      return
    }

    if (message.type === 'result' && typeof message.id === 'string') {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      pending.resolve({
        ok: message.ok === true,
        result: message.result,
        error: typeof message.error === 'string' ? message.error : undefined,
      })
    }
  }

  async run(code: string, timeoutMs?: number): Promise<FigmaBridgeRunResult> {
    if (!this.isPluginConnected() || !this.plugin) {
      throw new FigmaBridgeNotConnectedError()
    }
    const id = randomUUID()
    const limit = Math.min(Math.max(typeof timeoutMs === 'number' ? timeoutMs : RUN_DEFAULT_TIMEOUT_MS, 1_000), RUN_MAX_TIMEOUT_MS)

    return new Promise<FigmaBridgeRunResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Figma bridge call timed out after ${limit}ms.`))
      }, limit)
      this.pending.set(id, { resolve, reject, timer })
      try {
        ;(this.plugin as WebSocket).send(JSON.stringify({ type: 'run', id, code }))
      } catch (error) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  private rejectAllPending(error: Error): void {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
  }

  async stop(): Promise<void> {
    this.rejectAllPending(new Error('Figma bridge relay stopped.'))
    try {
      this.plugin?.close(4000, 'shutdown')
    } catch {
      /* noop */
    }
    this.plugin = null
    this.pluginInfo = null
    const server = this.server
    this.server = null
    this.token = null
    if (!server) return
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

export class FigmaBridgeNotConnectedError extends Error {
  constructor() {
    super(
      'No Sol Bridge Figma plugin is connected. Launch the "Sol Bridge" plugin in the open Figma editor ' +
        '(Plugins → Development → Sol Bridge) and click Connect, then retry. Until then, use the cookie/Dev-Mode read tier.',
    )
    this.name = 'FigmaBridgeNotConnectedError'
  }
}

export const figmaBridgeRelay = new FigmaBridgeRelay()
