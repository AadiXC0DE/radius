import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'

import type { RelayEnvelope } from '@inspector/contracts/cloud-agents'
import type { CloudAgentsClient } from '@main/lib/cloud-agents/client.ts'
import { hostCommand, identityGuard, remoteScriptLine, type RemoteHost } from './host.ts'

/**
 * Unified `RemoteHostTransport` abstraction across:
 * 1. User-controlled Macs (`amika:<rig>` or SSH) via `createSshHostTransport`
 * 2. Radius Cloud macOS VMs (`cloud:<vmId>`) via Option B GCP Cloud Relay WSS
 *
 * Higher layers (chat turns, `switch_workspace` moves, remote projects, folder
 * browsing) program against `RemoteHostTransport` without caring whether the
 * destination is a user's Mac mini over Amika or an `xnulinux` cloud VM in GCP.
 */
export interface RemoteProcessHandle extends EventEmitter {
  writeStdin(data: string | Buffer): void
  endStdin?(): void
  kill(): void
}

export interface RemoteSpawnOptions {
  /** Use base64-encoded chunks in both directions so binary streams (e.g. tar archives) stay byte-exact. */
  binary?: boolean
}

export interface WebRtcSignalingSession {
  sendOffer(sdp: string, timeoutMs?: number): Promise<{ sdp: string }>
  sendIceCandidate(candidate: Record<string, unknown>): void
  onIceCandidate(handler: (candidate: Record<string, unknown>) => void): void
  close(): void
}

export interface CloudVmHealthInfo {
  vmId: string
  hasTokens: boolean
  shellReady?: boolean
  desktopReady: boolean
}

export interface RemoteHostTransport {
  readonly kind: 'ssh-or-amika' | 'cloud-relay'
  readonly name: string
  exec(command: string, args?: readonly string[]): Promise<{ exitCode: number | null; stdout: string; stderr: string }>
  spawn(command: string, args?: readonly string[], options?: RemoteSpawnOptions): Promise<RemoteProcessHandle>
  health?(): Promise<CloudVmHealthInfo>
  launchRadius?(): Promise<boolean>
  openWebRtcSignaling?(): Promise<WebRtcSignalingSession>
  close(): void
}

export function createSshHostTransport(host: RemoteHost): RemoteHostTransport {
  const children = new Set<ChildProcess>()

  function spawnRemote(command: string, args: readonly string[]): ChildProcess {
    const script = host.machineId
      ? `${identityGuard(host.machineId)} exec "$@"`
      : 'exec "$@"'
    const cmd = hostCommand(host, remoteScriptLine(script, 'radius-transport', [command, ...args]))
    const child = spawn(cmd.program, cmd.args, { stdio: ['pipe', 'pipe', 'pipe'] })
    children.add(child)
    child.on('close', () => children.delete(child))
    return child
  }

  return {
    kind: 'ssh-or-amika',
    name: host.name,

    async exec(command, args = []) {
      const child = spawnRemote(command, args)
      let stdout = ''
      let stderr = ''
      child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
      child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
      const exitCode = await new Promise<number | null>((resolve, reject) => {
        child.on('error', reject)
        child.on('close', (code) => resolve(code))
      })
      return { exitCode, stdout, stderr }
    },

    async spawn(command, args = []) {
      const child = spawnRemote(command, args)
      const handle = new EventEmitter() as RemoteProcessHandle
      child.stdout?.on('data', (chunk: Buffer) => handle.emit('stdout', chunk.toString('utf8')))
      child.stderr?.on('data', (chunk: Buffer) => handle.emit('stderr', chunk.toString('utf8')))
      child.on('close', (code) => handle.emit('exit', code))
      child.on('error', (error) => handle.emit('error', error))
      handle.writeStdin = (data: string) => { child.stdin?.write(data) }
      handle.kill = () => { child.kill('SIGTERM') }
      return handle
    },

    close() {
      for (const child of children) child.kill('SIGTERM')
      children.clear()
    },
  }
}

export interface MinimalWebSocketClient {
  send(data: string): void
  close(): void
  onOpen(handler: () => void): void
  onMessage(handler: (data: string) => void): void
  onClose(handler: () => void): void
  onError(handler: (err: Error) => void): void
}

export interface CloudRelayTransportOptions {
  vmId: string
  name: string
  relayWsUrl: string
  getWorkOSAccessToken: () => Promise<string | null>
  /** Optional control-plane client used to auto-wake a stopped cloud VM on demand. */
  controlPlaneClient?: Pick<CloudAgentsClient, 'wakeCloudVm'>
  connectWebSocket: (url: string, headers: Record<string, string>) => MinimalWebSocketClient
}

export function createCloudRelayHostTransport(options: CloudRelayTransportOptions): RemoteHostTransport {
  let socket: MinimalWebSocketClient | null = null
  let connectPromise: Promise<MinimalWebSocketClient> | null = null
  const pendingRpc = new Map<string, { resolve: (env: Extract<RelayEnvelope, { type: 'rpc.response' }>) => void; reject: (err: Error) => void }>()
  const activeHandles = new Map<string, { handle: RemoteProcessHandle; push: (event: 'stdout' | 'stderr' | 'exit', payload: string | Buffer | number | null) => void }>()
  const webrtcWaiters = new Map<
    string,
    {
      resolveAnswer: (sdp: string) => void
      rejectAnswer: (err: Error) => void
      iceHandlers: Array<(c: Record<string, unknown>) => void>
    }
  >()

  function createBufferedHandle(): {
    handle: RemoteProcessHandle
    push: (event: 'stdout' | 'stderr' | 'exit', payload: string | Buffer | number | null) => void
  } {
    const handle = new EventEmitter() as RemoteProcessHandle
    const bufferedStdout: Array<string | Buffer> = []
    const bufferedStderr: Array<string | Buffer> = []
    let bufferedExit: { seen: boolean; code: number | null } = { seen: false, code: null }

    const origOn = handle.on.bind(handle)
    const origOnce = handle.once.bind(handle)
    const flushFor = (event: string | symbol) => {
      if (event === 'stdout' && bufferedStdout.length > 0) {
        const items = bufferedStdout.splice(0)
        for (const chunk of items) handle.emit('stdout', chunk)
      } else if (event === 'stderr' && bufferedStderr.length > 0) {
        const items = bufferedStderr.splice(0)
        for (const chunk of items) handle.emit('stderr', chunk)
      } else if (event === 'exit' && bufferedExit.seen) {
        const code = bufferedExit.code
        bufferedExit = { seen: false, code: null }
        handle.emit('exit', code)
      }
    }

    handle.on = ((event: string | symbol, listener: (...args: unknown[]) => void) => {
      origOn(event, listener)
      flushFor(event)
      return handle
    }) as RemoteProcessHandle['on']
    handle.once = ((event: string | symbol, listener: (...args: unknown[]) => void) => {
      origOnce(event, listener)
      flushFor(event)
      return handle
    }) as RemoteProcessHandle['once']

    return {
      handle,
      push(event, payload) {
        if (handle.listenerCount(event) > 0) {
          handle.emit(event, payload)
          return
        }
        if (event === 'stdout') bufferedStdout.push(Buffer.isBuffer(payload) ? payload : String(payload))
        else if (event === 'stderr') bufferedStderr.push(Buffer.isBuffer(payload) ? payload : String(payload))
        else bufferedExit = { seen: true, code: typeof payload === 'number' ? payload : null }
      },
    }
  }

  async function ensureConnected(): Promise<MinimalWebSocketClient> {
    if (socket) return socket
    if (connectPromise) return connectPromise
    connectPromise = (async () => {
      if (options.controlPlaneClient) {
        await options.controlPlaneClient.wakeCloudVm(options.vmId)
      }
      const token = await options.getWorkOSAccessToken()
      if (!token) throw new Error('WorkOS access token required for Cloud Relay')
      const base = options.relayWsUrl.replace(/\/$/, '')
      const url = `${base}/v1/relay/client?vmId=${encodeURIComponent(options.vmId)}`
      const ws = options.connectWebSocket(url, { authorization: `Bearer ${token}` })

      await new Promise<void>((resolve, reject) => {
        ws.onOpen(resolve)
        ws.onError(reject)
      })

      ws.onMessage((raw) => {
        let msg: RelayEnvelope
        try {
          msg = JSON.parse(raw) as RelayEnvelope
        } catch {
          return
        }
        if (msg.type === 'rpc.response') {
          const waiter = pendingRpc.get(msg.requestId)
          if (waiter) {
            pendingRpc.delete(msg.requestId)
            waiter.resolve(msg)
          }
          return
        }
        if (msg.type === 'stream.chunk') {
          const entry = activeHandles.get(msg.requestId)
          if (!entry) return
          const decoded = msg.encoding === 'base64' ? Buffer.from(msg.data, 'base64') : msg.data
          if (msg.stream === 'stdout') entry.push('stdout', decoded)
          else if (msg.stream === 'stderr') entry.push('stderr', decoded)
          else if (msg.stream === 'exit') {
            activeHandles.delete(msg.requestId)
            entry.push('exit', msg.exitCode ?? null)
          }
          return
        }
        if (msg.type === 'webrtc.answer') {
          webrtcWaiters.get(msg.sessionId)?.resolveAnswer(msg.sdp)
          return
        }
        if (msg.type === 'webrtc.ice') {
          for (const h of webrtcWaiters.get(msg.sessionId)?.iceHandlers ?? []) h(msg.candidate)
        }
      })

      ws.onClose(() => {
        socket = null
        connectPromise = null
        for (const [, w] of pendingRpc) w.reject(new Error('Cloud Relay disconnected'))
        pendingRpc.clear()
        for (const [, w] of webrtcWaiters) w.rejectAnswer(new Error('Cloud Relay disconnected'))
        webrtcWaiters.clear()
        for (const [, entry] of activeHandles) entry.push('exit', null)
        activeHandles.clear()
      })

      socket = ws
      return ws
    })()
    try {
      return await connectPromise
    } catch (error) {
      connectPromise = null
      throw error
    }
  }

  async function sendRpc(
    ws: MinimalWebSocketClient,
    method: 'exec' | 'spawn' | 'stdin' | 'kill' | 'health' | 'launch_radius',
    payload: Record<string, unknown>,
    requestId: string = randomUUID(),
  ): Promise<Extract<RelayEnvelope, { type: 'rpc.response' }>> {
    const responsePromise = new Promise<Extract<RelayEnvelope, { type: 'rpc.response' }>>((resolve, reject) => {
      pendingRpc.set(requestId, { resolve, reject })
    })
    const env: RelayEnvelope = { type: 'rpc.request', requestId, vmId: options.vmId, method, payload }
    ws.send(JSON.stringify(env))
    return await responsePromise
  }

  async function startProcess(
    command: string,
    args: readonly string[],
    onHandleCreated?: (handle: RemoteProcessHandle) => void,
    spawnOpts?: RemoteSpawnOptions,
  ): Promise<RemoteProcessHandle> {
    const ws = await ensureConnected()
    const requestId = randomUUID()
    const entry = createBufferedHandle()
    const { handle } = entry
    activeHandles.set(requestId, entry)
    const binary = spawnOpts?.binary === true
    handle.writeStdin = (data: string | Buffer) => {
      if (binary || Buffer.isBuffer(data)) {
        const b64 = (Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')).toString('base64')
        void sendRpc(ws, 'stdin', { targetRequestId: requestId, data: b64, encoding: 'base64' }).catch(() => {})
      } else {
        void sendRpc(ws, 'stdin', { targetRequestId: requestId, data }).catch(() => {})
      }
    }
    handle.endStdin = () => {
      void sendRpc(ws, 'stdin', { targetRequestId: requestId, data: '', eof: true }).catch(() => {})
    }
    handle.kill = () => {
      void sendRpc(ws, 'kill', { targetRequestId: requestId }).catch(() => {})
    }
    onHandleCreated?.(handle)
    const res = await sendRpc(ws, 'spawn', { command, args, ...(binary ? { binary: true } : {}) }, requestId)
    if (!res.ok) {
      activeHandles.delete(requestId)
      throw new Error(res.error ?? 'Cloud VM spawn failed')
    }
    return handle
  }

  return {
    kind: 'cloud-relay',
    name: options.name,

    async spawn(command, args = [], spawnOpts) {
      return await startProcess(command, args, undefined, spawnOpts)
    },

    async exec(command, args = []) {
      let stdout = ''
      let stderr = ''
      let resolveExit!: (code: number | null) => void
      const exitPromise = new Promise<number | null>((resolve) => { resolveExit = resolve })
      await startProcess(command, args, (handle) => {
        handle.on('stdout', (chunk: string) => { stdout += chunk })
        handle.on('stderr', (chunk: string) => { stderr += chunk })
        handle.once('exit', (code: number | null) => resolveExit(code))
      })
      const exitCode = await exitPromise
      return { exitCode, stdout, stderr }
    },

    async health(): Promise<CloudVmHealthInfo> {
      const ws = await ensureConnected()
      const res = await sendRpc(ws, 'health', {})
      if (!res.ok) throw new Error(res.error ?? 'Cloud VM health check failed')
      const r = (res.result ?? {}) as Partial<CloudVmHealthInfo>
      return {
        vmId: typeof r.vmId === 'string' ? r.vmId : options.vmId,
        hasTokens: Boolean(r.hasTokens),
        shellReady: Boolean(r.shellReady ?? r.desktopReady),
        desktopReady: Boolean(r.desktopReady),
      }
    },

    async launchRadius(): Promise<boolean> {
      const ws = await ensureConnected()
      const res = await sendRpc(ws, 'launch_radius', {})
      if (!res.ok) throw new Error(res.error ?? 'Cloud VM Radius launch failed')
      return true
    },

    async openWebRtcSignaling(): Promise<WebRtcSignalingSession> {
      const ws = await ensureConnected()
      const sessionId = randomUUID()
      let resolveAnswerFn: ((sdp: string) => void) | null = null
      let rejectAnswerFn: ((err: Error) => void) | null = null
      const iceHandlers: Array<(candidate: Record<string, unknown>) => void> = []
      webrtcWaiters.set(sessionId, {
        resolveAnswer: (sdp) => {
          const fn = resolveAnswerFn
          resolveAnswerFn = null
          rejectAnswerFn = null
          fn?.(sdp)
        },
        rejectAnswer: (err) => {
          const fn = rejectAnswerFn
          resolveAnswerFn = null
          rejectAnswerFn = null
          fn?.(err)
        },
        iceHandlers,
      })

      return {
        async sendOffer(sdp: string, timeoutMs = 25_000) {
          const answerPromise = new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => {
              resolveAnswerFn = null
              rejectAnswerFn = null
              reject(new Error('Timed out waiting for Cloud VM WebRTC answer'))
            }, timeoutMs)
            timer.unref?.()
            resolveAnswerFn = (ansSdp) => {
              clearTimeout(timer)
              resolve(ansSdp)
            }
            rejectAnswerFn = (err) => {
              clearTimeout(timer)
              reject(err)
            }
          })
          ws.send(JSON.stringify({ type: 'webrtc.offer', sessionId, vmId: options.vmId, sdp } satisfies RelayEnvelope))
          return { sdp: await answerPromise }
        },
        sendIceCandidate(candidate) {
          ws.send(JSON.stringify({ type: 'webrtc.ice', sessionId, vmId: options.vmId, candidate } satisfies RelayEnvelope))
        },
        onIceCandidate(handler) {
          iceHandlers.push(handler)
        },
        close() {
          const waiter = webrtcWaiters.get(sessionId)
          webrtcWaiters.delete(sessionId)
          waiter?.rejectAnswer(new Error('WebRTC signaling closed'))
        },
      }
    },

    close() {
      socket?.close()
      socket = null
      connectPromise = null
    },
  }
}
