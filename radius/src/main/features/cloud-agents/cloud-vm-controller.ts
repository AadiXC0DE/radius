import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { app, ipcMain, webContents as allWebContents } from 'electron'

import { createCloudAgentsClient, cloudAgentsBaseUrl, type CloudAgentsClient } from '@main/lib/cloud-agents/client'
import {
  createCloudRelayHostTransport,
  type MinimalWebSocketClient,
  type RemoteHostTransport,
  type WebRtcSignalingSession,
} from '@main/lib/remote-macs/transport'
import { getWorkOSAuthAccessToken, signInToWorkOSAuth } from '@main/lib/workos-auth'
import {
  CLOUD_VM_ATTACH_CONVERSATION_CHANNEL,
  CLOUD_VM_CREATE_CHANNEL,
  CLOUD_VM_DELETE_CHANNEL,
  CLOUD_VM_DETACH_CONVERSATION_CHANNEL,
  CLOUD_VM_GET_SESSION_CHANNEL,
  CLOUD_VM_GET_TURN_CHANNEL,
  CLOUD_VM_LAUNCH_RADIUS_CHANNEL,
  CLOUD_VM_LIST_CHANNEL,
  CLOUD_VM_SESSION_CHANGED_EVENT,
  CLOUD_VM_STOP_CHANNEL,
  CLOUD_VM_WAKE_CHANNEL,
  CLOUD_VM_WEBRTC_CLOSE_CHANNEL,
  CLOUD_VM_WEBRTC_ICE_EVENT,
  CLOUD_VM_WEBRTC_ICE_SEND_CHANNEL,
  CLOUD_VM_WEBRTC_OFFER_CHANNEL,
  type CloudVmIceServer,
  type CloudVmSummary,
  type CloudVmTurnCredentialsResult,
  type CloudVmViewerSession,
  type CloudVmWebRtcOfferResult,
} from '@shared/cloud-agents/viewer-contracts'

export const DEFAULT_CLOUD_AGENTS_URL = 'https://cloud-agents.radiusbrowser.com'

function resolveControlPlaneBaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = cloudAgentsBaseUrl(env)
  if (explicit) return explicit
  if (env.RADIUS_CLOUD_AGENTS_ENABLED === '1') return DEFAULT_CLOUD_AGENTS_URL
  return null
}

function deriveRelayWsUrl(controlPlaneUrl: string, env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.RADIUS_CLOUD_RELAY_WS_URL?.trim()
  if (explicit) return explicit.replace(/\/$/, '')
  return controlPlaneUrl
    .replace(/^https:\/\/cloud-agents-stg\./, 'wss://relay-stg.')
    .replace(/^https:\/\/cloud-agents\./, 'wss://relay.')
    .replace(/^https:/, 'wss:')
    .replace(/^http:/, 'ws:')
    .replace(/\/$/, '')
}

async function resolveAccessToken(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  if (!app.isPackaged) {
    const tokenFile = env.RADIUS_CLOUD_VM_ACCESS_TOKEN_FILE?.trim()
    if (tokenFile) {
      try {
        const raw = readFileSync(tokenFile, 'utf8').trim()
        if (raw) return raw
      } catch {
        // Fall through to WorkOS auth store.
      }
    }
  }
  return await getWorkOSAuthAccessToken()
}

type WsCtor = new (url: string, opts: { headers: Record<string, string> }) => {
  send(data: string): void
  close(): void
  on(event: string, listener: (...args: unknown[]) => void): void
}

async function connectNodeWebSocket(url: string, headers: Record<string, string>): Promise<MinimalWebSocketClient> {
  const mod = (await import('ws')) as { WebSocket?: WsCtor; default?: WsCtor }
  const Ws = mod.WebSocket ?? mod.default
  if (!Ws) throw new Error('ws WebSocket unavailable')
  const ws = new Ws(url, { headers })
  return {
    send: (data) => ws.send(data),
    close: () => ws.close(),
    onOpen: (h) => ws.on('open', h),
    onMessage: (h) => ws.on('message', (buf) => h(String(buf))),
    onClose: (h) => ws.on('close', h),
    onError: (h) => ws.on('error', (err) => h(err instanceof Error ? err : new Error(String(err)))),
  }
}

function broadcastEvent(channel: string, payload: unknown): void {
  for (const wc of allWebContents.getAllWebContents()) {
    if (!wc.isDestroyed()) {
      wc.send(channel, payload)
    }
  }
}

class CloudVmController {
  private client: CloudAgentsClient | null = null
  private relayWsUrl: string | null = null
  private readonly transports = new Map<string, RemoteHostTransport>()
  private readonly rtcSessions = new Map<string, { vmId: string; rtc: WebRtcSignalingSession }>()
  private readonly conversationSessions = new Map<string, CloudVmViewerSession>()

  private ensureClient(): { client: CloudAgentsClient; baseUrl: string } {
    const baseUrl = resolveControlPlaneBaseUrl()
    if (!baseUrl) {
      throw new Error('Cloud VMs are not configured (set RADIUS_CLOUD_AGENTS_URL or RADIUS_CLOUD_AGENTS_ENABLED=1).')
    }
    if (!this.client) {
      this.client = createCloudAgentsClient({
        baseUrl,
        getWorkOSAccessToken: () => resolveAccessToken(),
        onStepUpAuthRequired: async (signal) => {
          const res = await signInToWorkOSAuth({}, { surface: 'settings', signal })
          return Boolean(res.success && !res.pendingExternalBrowser)
        },
      })
    }
    return { client: this.client, baseUrl }
  }

  private async resolveRelayWs(): Promise<string> {
    if (this.relayWsUrl) return this.relayWsUrl
    const { client, baseUrl } = this.ensureClient()
    const explicit = process.env.RADIUS_CLOUD_RELAY_WS_URL?.trim()
    if (explicit) {
      this.relayWsUrl = explicit.replace(/\/$/, '')
      return this.relayWsUrl
    }
    try {
      const status = await client.status()
      if (status.relayWsUrl) {
        this.relayWsUrl = status.relayWsUrl.replace(/\/$/, '')
        return this.relayWsUrl
      }
    } catch {
      // Fall back to derived relay host.
    }
    this.relayWsUrl = deriveRelayWsUrl(baseUrl)
    return this.relayWsUrl
  }

  private async getTransport(vmId: string, name?: string): Promise<RemoteHostTransport> {
    const existing = this.transports.get(vmId)
    if (existing) return existing
    const { client } = this.ensureClient()
    const relayWsUrl = await this.resolveRelayWs()
    const transport = createCloudRelayHostTransport({
      vmId,
      name: name ?? vmId,
      relayWsUrl,
      getWorkOSAccessToken: () => resolveAccessToken(),
      controlPlaneClient: {
        wakeCloudVm: async (id) => {
          if (!app.isPackaged && process.env.RADIUS_CLOUD_VM_SKIP_WAKE === '1') {
            return { version: 1, egressBaseUrl: '', relayWsUrl, devices: [], machines: [], credentials: [], vms: [], audit: [] }
          }
          return await client.wakeCloudVm(id)
        },
      },
      connectWebSocket: (url, headers) => {
        // Synchronous wrapper around async ws import so createCloudRelayHostTransport gets a live handle immediately.
        let inner: MinimalWebSocketClient | null = null
        let closedBeforeOpen = false
        const pendingSends: string[] = []
        const openHandlers: Array<() => void> = []
        const msgHandlers: Array<(d: string) => void> = []
        const closeHandlers: Array<() => void> = []
        const errHandlers: Array<(e: Error) => void> = []
        void connectNodeWebSocket(url, headers).then(
          (sock) => {
            if (closedBeforeOpen) {
              sock.close()
              return
            }
            inner = sock
            for (const h of openHandlers) sock.onOpen(h)
            for (const h of msgHandlers) sock.onMessage(h)
            for (const h of closeHandlers) sock.onClose(h)
            for (const h of errHandlers) sock.onError(h)
            while (pendingSends.length > 0) {
              const queued = pendingSends.shift()
              if (queued !== undefined) sock.send(queued)
            }
          },
          (err) => {
            const e = err instanceof Error ? err : new Error(String(err))
            for (const h of errHandlers) h(e)
            for (const h of closeHandlers) h()
          },
        )
        return {
          send: (data) => {
            if (inner) inner.send(data)
            else pendingSends.push(data)
          },
          close: () => {
            closedBeforeOpen = true
            inner?.close()
          },
          onOpen: (h) => {
            if (inner) inner.onOpen(h)
            else openHandlers.push(h)
          },
          onMessage: (h) => {
            if (inner) inner.onMessage(h)
            else msgHandlers.push(h)
          },
          onClose: (h) => {
            if (inner) inner.onClose(h)
            else closeHandlers.push(h)
          },
          onError: (h) => {
            if (inner) inner.onError(h)
            else errHandlers.push(h)
          },
        }
      },
    })
    this.transports.set(vmId, transport)
    return transport
  }

  async listVms(): Promise<CloudVmSummary[]> {
    const baseUrl = resolveControlPlaneBaseUrl()
    if (!baseUrl) return []
    const token = await resolveAccessToken()
    if (!token) return []
    const { client } = this.ensureClient()
    const status = await client.status()
    if (status.relayWsUrl) this.relayWsUrl = status.relayWsUrl.replace(/\/$/, '')
    return status.vms.map((v) => ({
      id: v.id,
      name: v.name,
      state: v.state,
      identityTier: v.identityTier,
      gceZone: v.gceZone,
      createdAt: v.createdAt,
      lastActiveAt: v.lastActiveAt,
    }))
  }

  async createVm(input: { name: string; identityTier?: 'agent_only' | 'subset' | 'full' }): Promise<CloudVmSummary | null> {
    const { client } = this.ensureClient()
    const res = await client.createCloudVm({
      name: input.name,
      identityTier: input.identityTier ?? 'agent_only',
    })
    const vm = res.vm
    if (!vm) return null
    return {
      id: vm.id,
      name: vm.name,
      state: vm.state,
      identityTier: vm.identityTier,
      gceZone: vm.gceZone,
      createdAt: vm.createdAt,
      lastActiveAt: vm.lastActiveAt,
    }
  }

  async wakeVm(vmId: string): Promise<void> {
    const { client } = this.ensureClient()
    await client.wakeCloudVm(vmId)
  }

  async stopVm(vmId: string): Promise<void> {
    const { client } = this.ensureClient()
    this.transports.get(vmId)?.close()
    this.transports.delete(vmId)
    await client.stopCloudVm(vmId)
  }

  async deleteVm(vmId: string): Promise<void> {
    const { client } = this.ensureClient()
    this.transports.get(vmId)?.close()
    this.transports.delete(vmId)
    await client.deleteCloudVm(vmId)
  }

  async getTurnCredentials(vmId: string): Promise<CloudVmTurnCredentialsResult> {
    const token = await resolveAccessToken()
    if (!token) throw new Error('WorkOS authentication required for Cloud VM TURN credentials.')
    const relayWsUrl = await this.resolveRelayWs()
    const relayHttp = relayWsUrl.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:')
    const res = await fetch(`${relayHttp}/v1/relay/turn-credentials?vmId=${encodeURIComponent(vmId)}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`TURN credentials request failed (${res.status})`)
    const data = (await res.json()) as { iceServers?: CloudVmIceServer[] }
    return { vmId, iceServers: Array.isArray(data.iceServers) ? data.iceServers : [] }
  }

  async openWebRtcOffer(input: { vmId: string; sdp: string }): Promise<CloudVmWebRtcOfferResult> {
    const transport = await this.getTransport(input.vmId)
    const turn = await this.getTurnCredentials(input.vmId).catch(() => ({ vmId: input.vmId, iceServers: [] as CloudVmIceServer[] }))
    const openSignaling = transport.openWebRtcSignaling
    if (!openSignaling) throw new Error('Cloud VM transport does not support WebRTC signaling.')
    const rtc = await openSignaling()
    const sessionId = randomUUID()
    this.rtcSessions.set(sessionId, { vmId: input.vmId, rtc })
    rtc.onIceCandidate((candidate) => {
      broadcastEvent(CLOUD_VM_WEBRTC_ICE_EVENT, {
        vmId: input.vmId,
        sessionId,
        candidate,
      })
    })
    try {
      const answer = await rtc.sendOffer(input.sdp, 25_000)
      return {
        sessionId,
        sdp: answer.sdp,
        iceServers: turn.iceServers,
      }
    } catch (error) {
      this.rtcSessions.delete(sessionId)
      rtc.close()
      throw error
    }
  }

  sendWebRtcIce(input: { sessionId: string; candidate: Record<string, unknown> }): void {
    const entry = this.rtcSessions.get(input.sessionId)
    entry?.rtc.sendIceCandidate(input.candidate)
  }

  closeWebRtcSession(sessionId: string): void {
    const entry = this.rtcSessions.get(sessionId)
    if (!entry) return
    this.rtcSessions.delete(sessionId)
    entry.rtc.close()
  }

  async launchGuestRadius(vmId: string): Promise<boolean> {
    const transport = await this.getTransport(vmId)
    if (!transport.launchRadius) {
      throw new Error('Cloud VM transport does not support launch_radius RPC.')
    }
    return await transport.launchRadius()
  }

  getSession(conversationId: string): CloudVmViewerSession | null {
    const existing = this.conversationSessions.get(conversationId)
    if (existing) return existing
    if (!app.isPackaged) {
      const autoVmId = process.env.RADIUS_CLOUD_VM_AUTO_ATTACH_ID?.trim()
      if (autoVmId) {
        const session: CloudVmViewerSession = {
          conversationId,
          vmId: autoVmId,
          vmName: process.env.RADIUS_CLOUD_VM_AUTO_ATTACH_NAME?.trim() || 'Cloud Mac',
          state: 'live',
        }
        this.conversationSessions.set(conversationId, session)
        return session
      }
    }
    return null
  }

  attachConversation(input: { conversationId: string; vmId: string; vmName: string }): CloudVmViewerSession {
    const session: CloudVmViewerSession = {
      conversationId: input.conversationId,
      vmId: input.vmId,
      vmName: input.vmName,
      state: 'live',
    }
    this.conversationSessions.set(input.conversationId, session)
    broadcastEvent(CLOUD_VM_SESSION_CHANGED_EVENT, session)
    return session
  }

  detachConversation(conversationId: string): void {
    const prev = this.conversationSessions.get(conversationId)
    this.conversationSessions.delete(conversationId)
    if (prev) {
      broadcastEvent(CLOUD_VM_SESSION_CHANGED_EVENT, { ...prev, state: 'offline' satisfies CloudVmViewerSession['state'] })
    }
  }
}

export const cloudVmController = new CloudVmController()

let registered = false

export function registerCloudVmHandlers(): void {
  if (registered) return
  registered = true

  ipcMain.handle(CLOUD_VM_LIST_CHANNEL, async () => await cloudVmController.listVms())
  ipcMain.handle(CLOUD_VM_CREATE_CHANNEL, async (_e, input: { name: string; identityTier?: 'agent_only' | 'subset' | 'full' }) =>
    await cloudVmController.createVm(input),
  )
  ipcMain.handle(CLOUD_VM_WAKE_CHANNEL, async (_e, vmId: string) => { await cloudVmController.wakeVm(vmId); return true })
  ipcMain.handle(CLOUD_VM_STOP_CHANNEL, async (_e, vmId: string) => { await cloudVmController.stopVm(vmId); return true })
  ipcMain.handle(CLOUD_VM_DELETE_CHANNEL, async (_e, vmId: string) => { await cloudVmController.deleteVm(vmId); return true })
  ipcMain.handle(CLOUD_VM_GET_TURN_CHANNEL, async (_e, vmId: string) => await cloudVmController.getTurnCredentials(vmId))
  ipcMain.handle(CLOUD_VM_WEBRTC_OFFER_CHANNEL, async (_e, input: { vmId: string; sdp: string }) =>
    await cloudVmController.openWebRtcOffer(input),
  )
  ipcMain.handle(CLOUD_VM_WEBRTC_ICE_SEND_CHANNEL, (_e, input: { sessionId: string; candidate: Record<string, unknown> }) => {
    cloudVmController.sendWebRtcIce(input)
    return true
  })
  ipcMain.handle(CLOUD_VM_WEBRTC_CLOSE_CHANNEL, (_e, sessionId: string) => {
    cloudVmController.closeWebRtcSession(sessionId)
    return true
  })
  ipcMain.handle(CLOUD_VM_LAUNCH_RADIUS_CHANNEL, async (_e, vmId: string) => await cloudVmController.launchGuestRadius(vmId))
  ipcMain.handle(CLOUD_VM_GET_SESSION_CHANNEL, (_e, conversationId: string) => cloudVmController.getSession(conversationId))
  ipcMain.handle(CLOUD_VM_ATTACH_CONVERSATION_CHANNEL, (_e, input: { conversationId: string; vmId: string; vmName: string }) =>
    cloudVmController.attachConversation(input),
  )
  ipcMain.handle(CLOUD_VM_DETACH_CONVERSATION_CHANNEL, (_e, conversationId: string) => {
    cloudVmController.detachConversation(conversationId)
    return true
  })
}
