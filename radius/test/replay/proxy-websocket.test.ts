import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket, { WebSocketServer } from 'ws'

import type { ReplayManifest, ReplayStats } from '../../src/shared/replay/contracts.ts'

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') reject(new Error('server did not bind tcp'))
      else resolve(address.port)
    })
  })
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

function waitForClose(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once('close', () => resolve())
    ws.once('error', reject)
  })
}

function asWebSocketUrl(httpUrl: string, path: string): string {
  return `${httpUrl.replace(/^http:/, 'ws:')}${path}`
}

describe('ReplayProxy websocket transport', () => {
  test('records and replays an OpenAI Responses websocket fixture', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'replay-ws-'))
    const upstreamHttp = createServer()
    const upstreamWss = new WebSocketServer({ server: upstreamHttp, path: '/v1/responses' })
    let upstreamConnections = 0
    upstreamWss.on('connection', (ws) => {
      upstreamConnections += 1
      ws.on('message', () => {
        ws.send(JSON.stringify({ type: 'response.output_text.delta', delta: 'hello' }))
        ws.close(1000, 'done')
      })
    })

    const upstreamPort = await listen(upstreamHttp)
    process.env.BROWSER_SHELL_REPLAY_UPSTREAM_OPENAI = `http://127.0.0.1:${upstreamPort}`

    const [{ ReplayProxy }, { ReplayStore }] = await Promise.all([
      import('../../src/main/lib/replay/replay-proxy.ts'),
      import('../../src/main/lib/replay/replay-store.ts'),
    ])

    const store = new ReplayStore(dir)
    let manifest: ReplayManifest | null = {
      version: 1,
      scenario: 'ws-demo',
      metadata: {},
      entries: [],
    }
    const stats: ReplayStats = { recorded: 0, replayed: 0, unmatched: 0, passthrough: 0 }
    const proxy = new ReplayProxy({
      store,
      getMode: () => 'record',
      getScenario: () => 'ws-demo',
      getRapid: () => true,
      getManifest: () => manifest,
      onManifestUpdate: (m) => { manifest = m },
      onStats: (delta) => {
        stats.recorded += delta.recorded ?? 0
        stats.replayed += delta.replayed ?? 0
        stats.unmatched += delta.unmatched ?? 0
        stats.passthrough += delta.passthrough ?? 0
      },
    })
    let replayProxy: InstanceType<typeof ReplayProxy> | null = null

    try {
      const proxyUrl = await proxy.ensureStarted()
      const recordedMessages: string[] = []
      const recordClient = new WebSocket(asWebSocketUrl(proxyUrl, '/openai/v1/responses'), {
        headers: { authorization: 'Bearer test' },
      })
      recordClient.on('message', (data) => recordedMessages.push(data.toString()))
      await new Promise<void>((resolve) => recordClient.once('open', resolve))
      recordClient.send(JSON.stringify({
        type: 'response.create',
        response: {
          model: 'gpt-5.2',
          input: [{ role: 'user', content: 'hello from /Users/alice/project' }],
        },
      }))
      await waitForClose(recordClient)

      assert.equal(upstreamConnections, 1)
      assert.equal(recordedMessages.length, 1)
      assert.equal(stats.recorded, 1)
      assert.equal(manifest?.entries.length, 1)
      const entry = manifest!.entries[0]
      assert.equal(entry.transport, 'websocket')
      assert.equal(entry.endpoint, '/v1/responses')
      assert.equal(entry.status, 101)

      const rawFixture = readFileSync(store.responsePath('ws-demo', 'openai', entry.fingerprint), 'utf-8')
      assert.match(rawFixture, /"kind":"client"/)
      assert.match(rawFixture, /"kind":"server"/)
      assert.match(rawFixture, /"kind":"close"/)

      await proxy.stop()
      await closeServer(upstreamHttp)

      replayProxy = new ReplayProxy({
        store,
        getMode: () => 'replay',
        getScenario: () => 'ws-demo',
        getRapid: () => true,
        getManifest: () => manifest,
        onManifestUpdate: (m) => { manifest = m },
        onStats: (delta) => {
          stats.recorded += delta.recorded ?? 0
          stats.replayed += delta.replayed ?? 0
          stats.unmatched += delta.unmatched ?? 0
          stats.passthrough += delta.passthrough ?? 0
        },
      })
      const replayUrl = await replayProxy.ensureStarted()
      const replayMessages: string[] = []
      const replayClient = new WebSocket(asWebSocketUrl(replayUrl, '/openai/v1/responses'))
      replayClient.on('message', (data) => replayMessages.push(data.toString()))
      await new Promise<void>((resolve) => replayClient.once('open', resolve))
      replayClient.send(JSON.stringify({
        type: 'response.create',
        response: {
          model: 'gpt-5.2',
          input: [{ role: 'user', content: 'hello from /Users/bob/project' }],
        },
      }))
      await waitForClose(replayClient)
      await replayProxy.stop()

      assert.deepEqual(replayMessages, recordedMessages)
      assert.equal(stats.replayed, 1)
    } finally {
      upstreamWss.close()
      await replayProxy?.stop().catch(() => {})
      await proxy.stop().catch(() => {})
      await closeServer(upstreamHttp).catch(() => {})
      rmSync(dir, { recursive: true, force: true })
      delete process.env.BROWSER_SHELL_REPLAY_UPSTREAM_OPENAI
    }
  })
})
