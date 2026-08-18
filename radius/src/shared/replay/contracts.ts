// Shared contracts for the LLM-provider MITM replay subsystem.
//
// The replay system is a main-process-owned local HTTP proxy that
// intercepts the upstream LLM traffic of the Pi harness without
// touching the renderer. It runs in
// one of three modes:
//
//   off     — proxy is not started; Pi talks to real upstreams.
//   record  — proxy forwards each LLM request to the real upstream
//             and tees the SSE byte stream to disk.
//   replay  — proxy answers every request from a previously recorded
//             fixture without touching the network.
//
// The renderer never imports the proxy directly; it only sees the
// chat turn events flowing through the existing transport, so the chat
// surface is identical between production, recording, and replay.

export type ReplayMode = 'off' | 'record' | 'replay'

export type ReplayProvider = 'openai' | 'anthropic'
export type ReplayTransport = 'http' | 'websocket'

export const REPLAY_GET_STATUS_CHANNEL = 'browser-shell:replay:get-status'
export const REPLAY_ACTIVATE_REPLAY_CHANNEL = 'browser-shell:replay:activate-replay'
export const REPLAY_START_RECORDING_CHANNEL = 'browser-shell:replay:start-recording'
export const REPLAY_STOP_CHANNEL = 'browser-shell:replay:stop'
export const REPLAY_LIST_SCENARIOS_CHANNEL = 'browser-shell:replay:list-scenarios'
export const REPLAY_OPEN_FIXTURES_FOLDER_CHANNEL = 'browser-shell:replay:open-fixtures-folder'
export const REPLAY_STATUS_CHANGED_EVENT = 'browser-shell:replay:status-changed'

export interface ReplayStatus {
  mode: ReplayMode
  scenario: string | null
  fixturesRoot: string
  proxyUrl: string | null
  rapid: boolean
  /** Counts updated as requests pass through the proxy. */
  stats: ReplayStats
}

export interface ReplayStats {
  recorded: number
  replayed: number
  /** Requests that hit the proxy but found no matching fixture. */
  unmatched: number
  /** Requests forwarded to upstream while recording. */
  passthrough: number
}

export interface ReplayActivateRequest {
  mode: 'replay' | 'record'
  scenario: string
  rapid?: boolean
}

export interface ReplayActivateResponse {
  ok: boolean
  status: ReplayStatus
  error?: string
}

export interface ReplayScenarioInfo {
  name: string
  fixtureCount: number
  providers: ReplayProvider[]
  recordedAt: number | null
}

export interface ReplayManifestEntry {
  /** Sequential index in the order the request was recorded. */
  index: number
  provider: ReplayProvider
  /** Endpoint path under the provider, e.g. /v1/messages. */
  endpoint: string
  fingerprint: string
  /** Path of the response file relative to the scenario root. */
  file: string
  /** When the request was recorded (ms epoch). */
  recordedAt: number
  /** Total number of bytes in the recorded response. */
  responseBytes: number
  /** Status code returned by the upstream when recorded. */
  status: number
  /** Whether the response is an SSE stream. */
  streaming: boolean
  /** Missing means "http" for older fixtures. */
  transport?: ReplayTransport
}

export interface ReplayManifest {
  version: 1
  scenario: string
  /** Arbitrary metadata describing the recording session. */
  metadata: Record<string, unknown>
  entries: ReplayManifestEntry[]
}

/** Format of a recorded response file (line-delimited JSON). */
export interface ReplayResponseChunk {
  kind: 'chunk'
  /** Milliseconds since the first chunk of this response. */
  t: number
  /** Base64-encoded raw bytes received in this chunk. */
  b64: string
}

export interface ReplayResponseHead {
  /** First record in every response file. */
  kind: 'head'
  status: number
  headers: Record<string, string>
  streaming: boolean
}

export interface ReplayResponseFooter {
  kind: 'foot'
  /** Total elapsed ms from first chunk to end. */
  totalMs: number
}

export interface ReplayWebSocketHead {
  kind: 'ws-head'
  status: number
  headers: Record<string, string>
}

export interface ReplayWebSocketMessage {
  kind: 'client' | 'server'
  /** Milliseconds since the first recorded websocket frame. */
  t: number
  opcode: 'text' | 'binary'
  /** Base64-encoded frame payload. */
  b64: string
}

export interface ReplayWebSocketClose {
  kind: 'close'
  /** Milliseconds since the first recorded websocket frame. */
  t: number
  code: number
  reason: string
}
