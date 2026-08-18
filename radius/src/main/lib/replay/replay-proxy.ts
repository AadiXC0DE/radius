// Local HTTP proxy that intercepts agent-runtime traffic to OpenAI
// and Anthropic endpoints. Bound to 127.0.0.1 on a random port and
// owned by the main process.
//
//   record  — forwards request to the real upstream, tees response
//             bytes to disk via ReplayStore. Manifest is updated
//             with the new entry.
//   replay  — looks up the response file by fingerprint (with a
//             manifest-order fallback), streams the recorded bytes
//             back with original or compressed timing.
//
// Endpoint mapping:
//
//   /openai/...    -> https://api.openai.com/...
//   /anthropic/... -> https://api.anthropic.com/...

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { Readable, type Duplex } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket, { WebSocketServer, type RawData } from 'ws'

import type {
  ReplayManifest,
  ReplayManifestEntry,
  ReplayMode,
  ReplayProvider,
  ReplayStats,
  ReplayWebSocketClose,
  ReplayWebSocketHead,
  ReplayWebSocketMessage,
} from '@shared/replay/contracts'

import {
  classifyEndpoint,
  fingerprintWebSocketFrames,
  fingerprintRequest,
  type ParsedEndpoint,
  type RequestKind,
} from './replay-fingerprint.ts'
import type {
  ReplayStore} from './replay-store.ts';
import {
  entryTransport,
  openResponseWriter,
  pickManifestEntryByFingerprint,
  pickManifestEntryByOrder,
  readResponseRecords,
  writeResponseRecords,
} from './replay-store.ts'

const LOG = '[browser-shell:replay-proxy]'

const UPSTREAM_BY_PROVIDER: Record<ReplayProvider, string> = {
  openai: process.env.BROWSER_SHELL_REPLAY_UPSTREAM_OPENAI || 'https://api.openai.com',
  anthropic: process.env.BROWSER_SHELL_REPLAY_UPSTREAM_ANTHROPIC || 'https://api.anthropic.com',
}

interface ReplayProxyDeps {
  store: ReplayStore
  getMode(): ReplayMode
  getScenario(): string | null
  getRapid(): boolean
  getManifest(): ReplayManifest | null
  onStats(delta: Partial<ReplayStats>): void
  onManifestUpdate(manifest: ReplayManifest): void
}

export class ReplayProxy {
  private server: Server | null = null
  private wsServer: WebSocketServer | null = null
  private url: string | null = null
  private readonly consumedReplayEntries = new Set<number>()
  private readonly deps: ReplayProxyDeps

  constructor(deps: ReplayProxyDeps) {
    this.deps = deps
  }

  getUrl(): string | null {
    return this.url
  }

  async ensureStarted(): Promise<string> {
    if (this.server && this.url) return this.url
    const wsServer = new WebSocketServer({ noServer: true })
    const server = createServer((req, res) => {
      void this.handle(req, res).catch((err) => {
        console.warn(`${LOG} unhandled proxy error:`, err)
        if (!res.writableEnded) {
          res.statusCode = 502
          res.end(JSON.stringify({ error: 'Replay proxy error', detail: String(err) }))
        }
      })
    })
    server.on('upgrade', (req, socket, head) => {
      void this.handleUpgrade(req, socket, head, wsServer).catch((err) => {
        console.warn(`${LOG} unhandled websocket proxy error:`, err)
        socket.destroy()
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve())
    })
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Replay proxy failed to bind a port')
    }
    this.server = server
    this.wsServer = wsServer
    this.url = `http://127.0.0.1:${address.port}`
    this.consumedReplayEntries.clear()
    console.warn(`${LOG} listening on ${this.url}`)
    return this.url
  }

  async stop(): Promise<void> {
    if (!this.server) return
    const server = this.server
    const wsServer = this.wsServer
    this.server = null
    this.wsServer = null
    this.url = null
    this.consumedReplayEntries.clear()
    await Promise.all([
      new Promise<void>((resolve) => server.close(() => resolve())),
      wsServer ? new Promise<void>((resolve) => wsServer.close(() => resolve())) : Promise.resolve(),
    ])
  }

  private async handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    wsServer: WebSocketServer,
  ): Promise<void> {
    const parsed = classifyEndpoint(req.url ?? '/')
    if (!parsed.provider || parsed.kind !== 'openai-responses') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
      socket.destroy()
      return
    }

    wsServer.handleUpgrade(req, socket, head, (client) => {
      void this.handleWebSocket(client, req, parsed).catch((err) => {
        console.warn(`${LOG} websocket handler failed:`, err)
        closeWebSocket(client, 1011, 'Replay proxy error')
      })
    })
  }

  private async handleWebSocket(
    client: WebSocket,
    req: IncomingMessage,
    parsed: ParsedEndpoint,
  ): Promise<void> {
    const mode = this.deps.getMode()
    if (mode === 'record') {
      await this.handleWebSocketRecord(client, req, parsed)
      return
    }
    if (mode === 'replay') {
      await this.handleWebSocketReplay(client, parsed)
      return
    }
    await this.handleWebSocketPassthrough(client, req, parsed)
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const mode = this.deps.getMode()
    const url = req.url ?? '/'
    const parsed = classifyEndpoint(url)
    if (!parsed.provider) {
      res.statusCode = 404
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ error: 'No replay route for this path', path: url }))
      return
    }

    const body = await readBody(req)
    const fingerprint = fingerprintRequest(parsed.kind, body)
    if (mode === 'record') {
      await this.handleRecord(req, res, parsed, fingerprint, body)
      return
    }
    if (mode === 'replay') {
      await this.handleReplay(req, res, parsed, fingerprint, body)
      return
    }
    // mode === 'off' — proxy was started but mode flipped off; pass through.
    await this.passthroughOnly(req, res, parsed, body)
  }

  private async handleRecord(
    req: IncomingMessage,
    res: ServerResponse,
    parsed: ParsedEndpoint,
    fingerprint: string,
    body: Buffer,
  ): Promise<void> {
    const scenario = this.deps.getScenario()
    if (!scenario) {
      res.statusCode = 412
      res.end(JSON.stringify({ error: 'Replay proxy: no scenario active' }))
      return
    }
    const provider = parsed.provider as ReplayProvider
    const upstreamUrl = `${UPSTREAM_BY_PROVIDER[provider]}${parsed.endpoint}`
    const upstreamHeaders = sanitizeUpstreamHeaders(req.headers)

    let upstream: Response
    try {
      upstream = await fetch(upstreamUrl, {
        method: req.method ?? 'POST',
        headers: upstreamHeaders,
        body: body.byteLength === 0 ? undefined : new Uint8Array(body),
      })
    } catch (err) {
      console.warn(`${LOG} upstream fetch failed:`, err)
      res.statusCode = 502
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ error: 'Upstream fetch failed', detail: String(err) }))
      return
    }

    const responseHeaders = headersToObject(upstream.headers)
    const streaming = isSseHeaders(responseHeaders)
    res.statusCode = upstream.status
    forwardResponseHeaders(res, responseHeaders)

    const writer = await openResponseWriter(this.deps.store, scenario, provider, fingerprint)
    await writer.writeHead({ kind: 'head', status: upstream.status, headers: redactResponseHeaders(responseHeaders), streaming })

    let totalBytes = 0
    if (upstream.body) {
      const reader = (Readable.fromWeb(upstream.body as never)) as Readable
      reader.on('data', (chunk: Buffer) => {
        const u8 = chunk instanceof Buffer ? new Uint8Array(chunk) : new Uint8Array(chunk)
        totalBytes += u8.byteLength
        res.write(chunk)
        void writer.writeChunk(u8)
      })
      await new Promise<void>((resolve, reject) => {
        reader.on('end', resolve)
        reader.on('error', reject)
      })
    }
    res.end()
    const finished = await writer.finish()

    const manifest = this.deps.getManifest() ?? {
      version: 1 as const,
      scenario,
      metadata: {},
      entries: [] as ReplayManifestEntry[],
    }
    const existing = manifest.entries.findIndex((e) => e.provider === provider && e.fingerprint === fingerprint)
    const entry: ReplayManifestEntry = {
      index: existing >= 0 ? manifest.entries[existing].index : manifest.entries.length,
      provider,
      endpoint: parsed.endpoint,
      fingerprint,
      file: `${provider}/${fingerprint}.jsonl`,
      recordedAt: Date.now(),
      responseBytes: totalBytes,
      status: upstream.status,
      streaming,
      transport: 'http',
    }
    if (existing >= 0) manifest.entries[existing] = entry
    else manifest.entries.push(entry)
    this.deps.store.saveManifest(manifest)
    this.deps.onManifestUpdate(manifest)
    this.deps.onStats({ recorded: 1, passthrough: 1 })
    console.warn(`${LOG} recorded ${provider}${parsed.endpoint} -> ${finished.bytesWritten}B (${finished.totalMs}ms)`)
  }

  private async handleReplay(
    _req: IncomingMessage,
    res: ServerResponse,
    parsed: ParsedEndpoint,
    fingerprint: string,
    body: Buffer,
  ): Promise<void> {
    const manifest = this.deps.getManifest()
    const scenario = this.deps.getScenario()
    if (!manifest || !scenario) {
      res.statusCode = 412
      res.end(JSON.stringify({ error: 'Replay proxy: no scenario loaded' }))
      return
    }
    const provider = parsed.provider as ReplayProvider

    let entry = pickManifestEntryByFingerprint(manifest, provider, fingerprint, 'http')
    if (!entry) {
      entry = pickManifestEntryByOrder(manifest, provider, this.consumedReplayEntries, 'http')
      if (entry) {
        console.warn(
          `${LOG} fingerprint miss for ${provider}${parsed.endpoint}; falling back to manifest order entry #${entry.index}`,
        )
      }
    }
    if (!entry) {
      this.deps.onStats({ unmatched: 1 })
      console.warn(`${LOG} no fixture for ${provider}${parsed.endpoint} fingerprint=${fingerprint}`)
      res.statusCode = 502
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({
        error: 'No fixture matched this request',
        scenario,
        provider,
        endpoint: parsed.endpoint,
        fingerprint,
        kind: parsed.kind,
        bodyPreview: body.slice(0, 512).toString('utf-8'),
      }))
      return
    }
    this.consumedReplayEntries.add(entry.index)
    if (entryTransport(entry) !== 'http') {
      res.statusCode = 500
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ error: 'Fixture transport mismatch', file: entry.file, transport: entry.transport }))
      return
    }

    const path = this.deps.store.responsePath(scenario, provider, entry.fingerprint)
    const records = readResponseRecords(path)
    const head = records[0]
    if (!head || head.kind !== 'head') {
      res.statusCode = 500
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ error: 'Corrupt fixture: missing head record', file: entry.file }))
      return
    }
    res.statusCode = head.status
    forwardResponseHeaders(res, head.headers)

    const rapid = this.deps.getRapid()
    let prevT = 0
    for (const record of records) {
      if (record.kind !== 'chunk') continue
      const wait = Math.max(0, record.t - prevT)
      prevT = record.t
      if (!rapid && wait > 0) await delay(wait)
      res.write(Buffer.from(record.b64, 'base64'))
    }
    res.end()
    this.deps.onStats({ replayed: 1 })
  }

  private async handleWebSocketRecord(
    client: WebSocket,
    req: IncomingMessage,
    parsed: ParsedEndpoint,
  ): Promise<void> {
    const scenario = this.deps.getScenario()
    if (!scenario) {
      closeWebSocket(client, 1011, 'Replay proxy: no scenario active')
      return
    }

    const provider = parsed.provider as ReplayProvider
    const upstream = new WebSocket(upstreamWebSocketUrl(provider, parsed.endpoint, req.url ?? ''), {
      headers: sanitizeWebSocketUpstreamHeaders(req.headers),
    })
    let records: Array<ReplayWebSocketHead | ReplayWebSocketMessage | ReplayWebSocketClose> = []
    const pendingClientFrames: Array<{ data: RawData; isBinary: boolean }> = []
    let headRecord: ReplayWebSocketHead | null = null
    let firstFrameAt: number | null = null
    let upstreamOpened = false
    let finalized = false
    let serverBytes = 0

    const elapsed = (): number => {
      if (firstFrameAt === null) firstFrameAt = Date.now()
      return Date.now() - firstFrameAt
    }
    const recordMessage = (kind: 'client' | 'server', data: RawData, isBinary: boolean): ReplayWebSocketMessage => ({
      kind,
      t: elapsed(),
      opcode: isBinary ? 'binary' : 'text',
      b64: rawDataToBuffer(data).toString('base64'),
    })
    const resetExchange = (): void => {
      records = headRecord ? [{ ...headRecord, headers: { ...headRecord.headers } }] : []
      firstFrameAt = null
      finalized = false
      serverBytes = 0
    }
    const finalize = async (code = 1000, reason = ''): Promise<void> => {
      if (finalized) return
      finalized = true
      if (!records.some((record) => record.kind === 'close')) {
        records.push({ kind: 'close', t: elapsed(), code, reason })
      }
      const recordsToWrite = [...records]
      const serverBytesToWrite = serverBytes
      if (
        !upstreamOpened
        || !recordsToWrite.some((record) => record.kind === 'client')
        || !recordsToWrite.some((record) => record.kind === 'server' || record.kind === 'close')
      ) {
        return
      }
      const clientFrames = recordsToWrite.filter((record): record is ReplayWebSocketMessage => record.kind === 'client')
      const fingerprint = fingerprintWebSocketFrames(parsed.kind, clientFrames)
      const manifest = this.deps.getManifest() ?? {
        version: 1 as const,
        scenario,
        metadata: {},
        entries: [] as ReplayManifestEntry[],
      }
      const existing = manifest.entries.findIndex((entry) => (
        entry.provider === provider
        && entry.fingerprint === fingerprint
        && entryTransport(entry) === 'websocket'
      ))
      const entry: ReplayManifestEntry = {
        index: existing >= 0 ? manifest.entries[existing].index : manifest.entries.length,
        provider,
        endpoint: parsed.endpoint,
        fingerprint,
        file: `${provider}/${fingerprint}.jsonl`,
        recordedAt: Date.now(),
        responseBytes: serverBytesToWrite,
        status: 101,
        streaming: true,
        transport: 'websocket',
      }
      const written = await writeResponseRecords(this.deps.store, scenario, provider, fingerprint, recordsToWrite)
      if (existing >= 0) manifest.entries[existing] = entry
      else manifest.entries.push(entry)
      this.deps.store.saveManifest(manifest)
      this.deps.onManifestUpdate(manifest)
      this.deps.onStats({ recorded: 1, passthrough: 1 })
      console.warn(`${LOG} recorded websocket ${provider}${parsed.endpoint} -> ${written.bytesWritten}B (${serverBytesToWrite} upstream bytes)`)
    }

    upstream.once('upgrade', (res) => {
      headRecord = {
        kind: 'ws-head',
        status: res.statusCode ?? 101,
        headers: redactResponseHeaders(sanitizeHeaderObject(res.headers)),
      }
      records.push(headRecord)
    })
    upstream.once('open', () => {
      upstreamOpened = true
      for (const frame of pendingClientFrames.splice(0)) {
        upstream.send(frame.data, { binary: frame.isBinary })
      }
    })
    upstream.on('message', (data, isBinary) => {
      const record = recordMessage('server', data, isBinary)
      records.push(record)
      serverBytes += rawDataToBuffer(data).byteLength
      if (client.readyState === WebSocket.OPEN) {
        client.send(data, { binary: isBinary })
      }
      if (isOpenAIResponseCompletedFrame(record)) {
        void finalize(1000, '').then(() => {
          resetExchange()
        })
      }
    })
    upstream.once('close', (code, reason) => {
      const reasonText = reason.toString('utf-8')
      records.push({ kind: 'close', t: elapsed(), code, reason: reasonText })
      void finalize(code, reasonText).finally(() => {
        closeWebSocket(client, code, reasonText)
      })
    })
    upstream.once('error', (err) => {
      console.warn(`${LOG} upstream websocket failed:`, err)
      closeWebSocket(client, 1011, 'Upstream websocket failed')
      void finalize(1011, 'Upstream websocket failed')
    })

    client.on('message', (data, isBinary) => {
      records.push(recordMessage('client', data, isBinary))
      if (upstream.readyState === WebSocket.OPEN) {
        upstream.send(data, { binary: isBinary })
      } else {
        pendingClientFrames.push({ data, isBinary })
      }
    })
    client.once('close', (code, reason) => {
      const reasonText = reason.toString('utf-8')
      if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
        closeWebSocket(upstream, code, reasonText)
      }
      void finalize(code, reasonText)
    })
    client.once('error', () => {
      if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
        upstream.close(1011, 'Client websocket failed')
      }
      void finalize(1011, 'Client websocket failed')
    })
  }

  private async handleWebSocketReplay(
    client: WebSocket,
    parsed: ParsedEndpoint,
  ): Promise<void> {
    const manifest = this.deps.getManifest()
    const scenario = this.deps.getScenario()
    if (!manifest || !scenario) {
      closeWebSocket(client, 1011, 'Replay proxy: no scenario loaded')
      return
    }

    const provider = parsed.provider as ReplayProvider
    const clientFrames: ReplayWebSocketMessage[] = []
    let replayStarted = false
    let fallbackTimer: NodeJS.Timeout | null = null

    const startReplay = async (allowOrderFallback: boolean): Promise<void> => {
      if (replayStarted) return
      const fingerprint = fingerprintWebSocketFrames(parsed.kind, clientFrames)
      let entry = pickManifestEntryByFingerprint(manifest, provider, fingerprint, 'websocket')
      if (!entry && allowOrderFallback) {
        entry = pickManifestEntryByOrder(manifest, provider, this.consumedReplayEntries, 'websocket')
        if (entry) {
          console.warn(
            `${LOG} websocket fingerprint miss for ${provider}${parsed.endpoint}; falling back to manifest order entry #${entry.index}`,
          )
        }
      }
      if (!entry) return
      replayStarted = true
      if (fallbackTimer) clearTimeout(fallbackTimer)
      this.consumedReplayEntries.add(entry.index)
      await this.playWebSocketFixture(client, scenario, provider, entry)
    }

    client.on('message', (data, isBinary) => {
      if (replayStarted) return
      clientFrames.push({
        kind: 'client',
        t: 0,
        opcode: isBinary ? 'binary' : 'text',
        b64: rawDataToBuffer(data).toString('base64'),
      })
      void startReplay(false)
      if (!replayStarted) {
        if (fallbackTimer) clearTimeout(fallbackTimer)
        fallbackTimer = setTimeout(() => {
          void startReplay(true).then(() => {
            if (!replayStarted) {
              this.deps.onStats({ unmatched: 1 })
              closeWebSocket(client, 1011, 'No fixture matched this websocket request')
            }
          })
        }, 75)
      }
    })
    client.once('close', () => {
      if (fallbackTimer) clearTimeout(fallbackTimer)
    })
  }

  private async playWebSocketFixture(
    client: WebSocket,
    scenario: string,
    provider: ReplayProvider,
    entry: ReplayManifestEntry,
  ): Promise<void> {
    if (entryTransport(entry) !== 'websocket') {
      closeWebSocket(client, 1011, 'Fixture transport mismatch')
      return
    }
    const path = this.deps.store.responsePath(scenario, provider, entry.fingerprint)
    const records = readResponseRecords(path)
    const rapid = this.deps.getRapid()
    let prevT = 0
    for (const record of records) {
      if (record.kind !== 'server' && record.kind !== 'close') continue
      const wait = Math.max(0, record.t - prevT)
      prevT = record.t
      if (!rapid && wait > 0) await delay(wait)
      if (record.kind === 'server') {
        if (client.readyState !== WebSocket.OPEN) return
        client.send(Buffer.from(record.b64, 'base64'), { binary: record.opcode === 'binary' })
      } else if (record.kind === 'close') {
        closeWebSocket(client, record.code, record.reason)
      }
    }
    this.deps.onStats({ replayed: 1 })
  }

  private async handleWebSocketPassthrough(
    client: WebSocket,
    req: IncomingMessage,
    parsed: ParsedEndpoint,
  ): Promise<void> {
    const upstream = new WebSocket(upstreamWebSocketUrl(parsed.provider as ReplayProvider, parsed.endpoint, req.url ?? ''), {
      headers: sanitizeWebSocketUpstreamHeaders(req.headers),
    })
    const pendingClientFrames: Array<{ data: RawData; isBinary: boolean }> = []
    upstream.once('open', () => {
      for (const frame of pendingClientFrames.splice(0)) {
        upstream.send(frame.data, { binary: frame.isBinary })
      }
    })
    client.on('message', (data, isBinary) => {
      if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary })
      else pendingClientFrames.push({ data, isBinary })
    })
    upstream.on('message', (data, isBinary) => {
      if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary })
    })
    upstream.once('close', (code, reason) => closeWebSocket(client, code, reason.toString('utf-8')))
    upstream.once('error', () => closeWebSocket(client, 1011, 'Upstream websocket failed'))
    client.once('close', (code, reason) => closeWebSocket(upstream, code, reason.toString('utf-8')))
  }

  private async passthroughOnly(
    req: IncomingMessage,
    res: ServerResponse,
    parsed: ParsedEndpoint,
    body: Buffer,
  ): Promise<void> {
    if (!parsed.provider) {
      res.statusCode = 404
      res.end()
      return
    }
    const upstream = await fetch(`${UPSTREAM_BY_PROVIDER[parsed.provider]}${parsed.endpoint}`, {
      method: req.method ?? 'POST',
      headers: sanitizeUpstreamHeaders(req.headers),
      body: body.byteLength === 0 ? undefined : new Uint8Array(body),
    })
    res.statusCode = upstream.status
    forwardResponseHeaders(res, headersToObject(upstream.headers))
    if (upstream.body) {
      const reader = Readable.fromWeb(upstream.body as never) as Readable
      reader.pipe(res)
    } else {
      res.end()
    }
    this.deps.onStats({ passthrough: 1 })
  }
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function sanitizeUpstreamHeaders(headers: IncomingMessage['headers']): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (!value) continue
    if (key === 'host' || key === 'content-length' || key === 'connection') continue
    out[key] = Array.isArray(value) ? value.join(', ') : String(value)
  }
  return out
}

function sanitizeWebSocketUpstreamHeaders(headers: IncomingMessage['headers']): Record<string, string> {
  const out: Record<string, string> = {}
  const skip = new Set([
    'host',
    'connection',
    'upgrade',
    'sec-websocket-key',
    'sec-websocket-version',
    'sec-websocket-extensions',
    'sec-websocket-protocol',
  ])
  for (const [key, value] of Object.entries(headers)) {
    if (!value) continue
    if (skip.has(key.toLowerCase())) continue
    out[key] = Array.isArray(value) ? value.join(', ') : String(value)
  }
  return out
}

function sanitizeHeaderObject(headers: IncomingMessage['headers']): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (!value) continue
    out[key] = Array.isArray(value) ? value.join(', ') : String(value)
  }
  return out
}

function upstreamWebSocketUrl(provider: ReplayProvider, endpoint: string, rawUrl: string): string {
  const base = new URL(UPSTREAM_BY_PROVIDER[provider])
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
  base.pathname = endpoint
  const query = rawUrl.includes('?') ? rawUrl.slice(rawUrl.indexOf('?')) : ''
  return `${base.toString().replace(/\/$/, '')}${query}`
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data
  if (Array.isArray(data)) return Buffer.concat(data)
  return Buffer.from(data)
}

function isOpenAIResponseCompletedFrame(record: ReplayWebSocketMessage): boolean {
  if (record.kind !== 'server' || record.opcode !== 'text') return false
  try {
    const parsed = JSON.parse(Buffer.from(record.b64, 'base64').toString('utf-8')) as { type?: unknown }
    return parsed.type === 'response.completed'
  } catch {
    return false
  }
}

function closeWebSocket(ws: WebSocket, code: number, reason: string): void {
  const closeCode = isSendableCloseCode(code) ? code : 1011
  const closeReason = Buffer.byteLength(reason) <= 123 ? reason : reason.slice(0, 123)
  if (ws.readyState === WebSocket.OPEN) {
    ws.close(closeCode, closeReason)
  } else if (ws.readyState === WebSocket.CONNECTING) {
    ws.terminate()
  }
}

function isSendableCloseCode(code: number): boolean {
  return code === 1000 || (code >= 3000 && code <= 4999) || (code >= 1001 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006)
}

function headersToObject(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {}
  headers.forEach((value, key) => {
    out[key] = value
  })
  return out
}

function forwardResponseHeaders(res: ServerResponse, headers: Record<string, string>): void {
  for (const [key, value] of Object.entries(headers)) {
    if (key === 'transfer-encoding' || key === 'connection') continue
    if (key === 'content-encoding') continue
    if (key === 'content-length') continue
    try {
      res.setHeader(key, value)
    } catch {
      /* ignore invalid header */
    }
  }
}

const REDACTED_RESPONSE_HEADERS = new Set([
  'set-cookie',
  'authorization',
  'x-api-key',
  'x-organization-id',
])

function redactResponseHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    if (REDACTED_RESPONSE_HEADERS.has(k.toLowerCase())) {
      out[k] = '[redacted]'
    } else {
      out[k] = v
    }
  }
  return out
}

function isSseHeaders(headers: Record<string, string>): boolean {
  const ct = headers['content-type'] ?? headers['Content-Type'] ?? ''
  return ct.includes('text/event-stream')
}

export type { RequestKind }
