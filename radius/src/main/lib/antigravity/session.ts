import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import {
  ClientSideConnection, PROTOCOL_VERSION, ndJsonStream,
  type LoadSessionResponse, type RequestPermissionRequest, type RequestPermissionResponse,
  type SessionNotification,
} from '@agentclientprotocol/sdk'
import type { RuntimeAgentTurnStartInput } from '@main/lib/agent-runtime/extensions/types.ts'
import type { startAntigravityBrowserMcp } from './browser-mcp.ts'

type BrowserMcp = Awaited<ReturnType<typeof startAntigravityBrowserMcp>>
export type AntigravitySpawn = (cwd: string, environment?: NodeJS.ProcessEnv) =>
  Promise<ChildProcessWithoutNullStreams> | ChildProcessWithoutNullStreams

export class AntigravitySession {
  readonly acp: ClientSideConnection
  readonly terminated: Promise<never>
  private idleTimer?: NodeJS.Timeout
  private closed = false
  sessionId?: string
  configuration: LoadSessionResponse = {}
  supportsSteering = false
  sessionUpdate?: (update: SessionNotification) => void | Promise<void>
  requestPermission?: (request: RequestPermissionRequest) => Promise<RequestPermissionResponse>

  constructor(
    readonly child: ChildProcessWithoutNullStreams,
    readonly browserMcp: BrowserMcp,
    readonly environmentKey: string,
    readonly onClose: () => void,
  ) {
    child.stderr.resume()
    this.terminated = new Promise<never>((_, reject) => {
      child.once('error', reject)
      child.once('close', (code, signal) => {
        reject(new Error(`Antigravity exited (${code ?? signal ?? 'unknown'}).`))
      })
    })
    void this.terminated.catch(() => { void this.close().catch(() => {}) })
    this.acp = new ClientSideConnection(() => ({
      sessionUpdate: async notification => {
        const { sessionId, update } = notification
        if (this.sessionId === sessionId) {
          if (update.sessionUpdate === 'config_option_update') this.configuration.configOptions = update.configOptions
          if (update.sessionUpdate === 'current_mode_update' && this.configuration.modes) {
            this.configuration.modes.currentModeId = update.currentModeId
          }
        }
        await this.sessionUpdate?.(notification)
      },
      requestPermission: async request => this.requestPermission?.(request) ?? { outcome: { outcome: 'cancelled' } },
    }), ndJsonStream(
      Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    ))
    void this.acp.closed.catch(() => {})
  }

  call<T>(response: Promise<T>): Promise<T> {
    return Promise.race([response, this.terminated])
  }

  async initialize(cwd: string, resumeId?: string): Promise<void> {
    const initialized = await this.call(this.acp.initialize({
      protocolVersion: PROTOCOL_VERSION,
      clientInfo: { name: 'radius', title: 'Radius', version: '1' },
      clientCapabilities: {},
    }))
    if (initialized.protocolVersion !== PROTOCOL_VERSION) throw new Error('Unsupported Antigravity protocol version.')
    const version = /^(?:v|agy_acp_server_)?(\d+)\.(\d+)\./.exec(initialized.agentInfo?.version ?? '')
    const major = Number(version?.[1])
    this.supportsSteering = major > 1 || (major === 1 && Number(version?.[2]) >= 5)
    const params = { cwd, mcpServers: [this.browserMcp.server] }
    if (resumeId) {
      const request = { ...params, sessionId: resumeId }
      this.configuration = await this.call(initialized.agentCapabilities?.sessionCapabilities?.resume
        ? this.acp.unstable_resumeSession(request)
        : this.acp.loadSession(request))
      this.sessionId = resumeId
    } else {
      const session = await this.call(this.acp.newSession(params))
      this.configuration = session
      this.sessionId = session.sessionId
    }
    if (!this.sessionId) throw new Error('Antigravity did not return a session ID.')
  }

  attach(input: RuntimeAgentTurnStartInput): void {
    clearTimeout(this.idleTimer)
    this.sessionUpdate = undefined
    this.requestPermission = undefined
    this.browserMcp.attach(input)
  }

  idle(): void {
    if (this.closed) return
    this.browserMcp.detach()
    this.requestPermission = undefined
    this.sessionUpdate = undefined
    this.idleTimer = setTimeout(() => { void this.close().catch(() => {}) }, 30 * 60_000).unref()
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.sessionUpdate = undefined
    this.requestPermission = undefined
    clearTimeout(this.idleTimer)
    this.onClose()
    this.child.stdin.end()
    const drained = this.child.exitCode === null && this.child.signalCode === null
      ? new Promise<void>(resolve => {
        const timer = setTimeout(() => this.child.kill('SIGKILL'), 1000).unref()
        this.child.once('close', () => {
          clearTimeout(timer)
          resolve()
        })
      })
      : Promise.resolve()
    await Promise.all([drained, this.browserMcp.close()])
  }
}
