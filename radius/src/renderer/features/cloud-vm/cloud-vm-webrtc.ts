import type { CloudVmInputMessage } from './cloud-vm-input'

export type CloudVmConnectionState = 'connecting' | 'connected' | 'disconnected' | 'failed'

export interface CloudVmStreamStats {
  fps: number | null
  rttMs: number | null
  width: number
  height: number
  dataChannelOpen: boolean
}

export interface CloudVmWebRtcHandle {
  sendInput(message: CloudVmInputMessage): void
  close(): void
}

/**
 * Establishes a live low-latency WebRTC video + `'input'` data-channel session
 * to a Radius Cloud Mac VM using the main-process relay signaling bridge and
 * ephemeral RFC 5766 TURN credentials.
 */
export function connectCloudVmWebRtc(options: {
  vmId: string
  videoElement: HTMLVideoElement
  onStateChange: (state: CloudVmConnectionState, error?: string) => void
  onStats: (stats: CloudVmStreamStats) => void
}): CloudVmWebRtcHandle {
  const api = window.browserShell?.cloudVms
  let closed = false
  let pc: RTCPeerConnection | null = null
  let channel: RTCDataChannel | null = null
  let sessionId: string | null = null
  let remoteDescriptionSet = false
  let unsubscribeIce: (() => void) | null = null
  let statsTimer: ReturnType<typeof setInterval> | null = null
  const pendingLocalIce: Array<Record<string, unknown>> = []
  const pendingRemoteIce = new Map<string, Array<Record<string, unknown>>>()

  const sendInput = (message: CloudVmInputMessage) => {
    if (closed || !channel || channel.readyState !== 'open') return
    try {
      channel.send(JSON.stringify(message))
    } catch {
      // Ignore transient data-channel errors during disconnect.
    }
  }

  const close = () => {
    if (closed) return
    closed = true
    if (statsTimer) clearInterval(statsTimer)
    statsTimer = null
    unsubscribeIce?.()
    unsubscribeIce = null
    if (channel && channel.readyState === 'open') {
      try { channel.send(JSON.stringify({ t: 'release' })) } catch { /* closing */ }
    }
    try { channel?.close() } catch { /* closing */ }
    channel = null
    try { pc?.close() } catch { /* closing */ }
    pc = null
    if (sessionId && api) {
      void api.closeWebRtcSession(sessionId).catch(() => {})
    }
    sessionId = null
    if (options.videoElement.srcObject) {
      options.videoElement.srcObject = null
    }
  }

  void (async () => {
    if (!api) {
      options.onStateChange('failed', 'Cloud VM bridge unavailable')
      return
    }
    options.onStateChange('connecting')
    try {
      const turn = await api.getTurnCredentials(options.vmId).catch(() => ({ vmId: options.vmId, iceServers: [] }))
      if (closed) return
      const peer = new RTCPeerConnection({
        iceServers: turn.iceServers as RTCIceServer[],
        iceTransportPolicy: 'all',
      })
      pc = peer

      peer.addTransceiver('video', { direction: 'recvonly' })
      const dc = peer.createDataChannel('input', { ordered: true })
      channel = dc
      dc.onopen = () => {
        if (!closed) {
          options.onStats({
            fps: null,
            rttMs: null,
            width: options.videoElement.videoWidth,
            height: options.videoElement.videoHeight,
            dataChannelOpen: true,
          })
        }
      }

      peer.ontrack = (event) => {
        if (closed) return
        const stream = event.streams[0] ?? new MediaStream([event.track])
        options.videoElement.srcObject = stream
        for (const receiver of peer.getReceivers()) {
          const r = receiver as RTCRtpReceiver & { jitterBufferTarget?: number; playoutDelayHint?: number }
          if ('jitterBufferTarget' in r) r.jitterBufferTarget = 0
          if ('playoutDelayHint' in r) r.playoutDelayHint = 0
        }
        void options.videoElement.play().catch(() => {})
      }

      peer.onconnectionstatechange = () => {
        if (closed) return
        const state = peer.connectionState
        if (state === 'connected') options.onStateChange('connected')
        else if (state === 'failed') options.onStateChange('failed', 'WebRTC connection failed')
        else if (state === 'disconnected' || state === 'closed') options.onStateChange('disconnected')
      }

      peer.onicecandidate = (event) => {
        if (closed || !event.candidate) return
        const candJson = event.candidate.toJSON() as Record<string, unknown>
        if (sessionId) {
          void api.sendWebRtcIce({ sessionId, candidate: candJson }).catch(() => {})
        } else {
          pendingLocalIce.push(candJson)
        }
      }

      unsubscribeIce = api.onWebRtcIce((iceEvent) => {
        if (closed || iceEvent.vmId !== options.vmId) return
        if (sessionId && remoteDescriptionSet) {
          if (iceEvent.sessionId !== sessionId) return
          void peer.addIceCandidate(iceEvent.candidate as RTCIceCandidateInit).catch(() => {})
          return
        }
        const bucket = pendingRemoteIce.get(iceEvent.sessionId) ?? []
        if (bucket.length < 64) {
          bucket.push(iceEvent.candidate)
          pendingRemoteIce.set(iceEvent.sessionId, bucket)
        }
      })

      const offer = await peer.createOffer()
      if (closed) return
      await peer.setLocalDescription(offer)
      if (!offer.sdp) throw new Error('Empty local WebRTC SDP offer')

      const answer = await api.openWebRtcOffer({ vmId: options.vmId, sdp: offer.sdp })
      if (closed) {
        void api.closeWebRtcSession(answer.sessionId).catch(() => {})
        return
      }
      sessionId = answer.sessionId
      while (pendingLocalIce.length > 0) {
        const cand = pendingLocalIce.shift()
        if (cand) void api.sendWebRtcIce({ sessionId, candidate: cand }).catch(() => {})
      }
      await peer.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
      if (closed) return
      remoteDescriptionSet = true
      const bufferedRemote = pendingRemoteIce.get(answer.sessionId) ?? []
      pendingRemoteIce.clear()
      for (const cand of bufferedRemote) {
        await peer.addIceCandidate(cand as RTCIceCandidateInit).catch(() => {})
      }
      if (Array.isArray(answer.candidates)) {
        for (const cand of answer.candidates) {
          await peer.addIceCandidate(cand as RTCIceCandidateInit).catch(() => {})
        }
      }

      let lastFrames = 0
      statsTimer = setInterval(async () => {
        if (closed || !pc || pc.connectionState !== 'connected') return
        try {
          let fps: number | null = null
          let rttMs: number | null = null
          const report = await pc.getStats()
          for (const stat of report.values()) {
            const s = stat as Record<string, unknown>
            if (s.type === 'inbound-rtp' && s.kind === 'video') {
              const frames = typeof s.framesDecoded === 'number' ? s.framesDecoded : 0
              fps = typeof s.framesPerSecond === 'number' ? Math.round(s.framesPerSecond) : Math.max(0, frames - lastFrames)
              lastFrames = frames
            }
            if (s.type === 'candidate-pair' && s.nominated === true && typeof s.currentRoundTripTime === 'number') {
              rttMs = Math.round(s.currentRoundTripTime * 1000)
            }
          }
          options.onStats({
            fps,
            rttMs,
            width: options.videoElement.videoWidth,
            height: options.videoElement.videoHeight,
            dataChannelOpen: channel?.readyState === 'open',
          })
        } catch {
          // Ignore stats polling errors.
        }
      }, 1_000)
    } catch (error) {
      if (!closed) {
        options.onStateChange('failed', error instanceof Error ? error.message : 'Failed to connect Cloud VM stream')
      }
    }
  })()

  return { sendInput, close }
}
