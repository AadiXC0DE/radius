import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import WebSocket from 'ws'

import { FigmaBridgeNotConnectedError, figmaBridgeRelay } from '../../src/main/features/figma-bridge/figma-bridge-relay.ts'

const TOKEN = 'test-token-abc'
let port = 0

before(async () => {
  const started = await figmaBridgeRelay.start({ port: 0, token: TOKEN, requireToken: true })
  port = started.port
})

after(async () => {
  await figmaBridgeRelay.stop()
})

function connectFakePlugin(token: string | null): Promise<WebSocket> {
  const url = `ws://127.0.0.1:${port}/` + (token ? `?token=${encodeURIComponent(token)}` : '')
  const ws = new WebSocket(url)
  return new Promise((resolve, reject) => {
    ws.on('open', () => resolve(ws))
    ws.on('error', reject)
    ws.on('close', (code) => reject(new Error(`closed ${code}`)))
  })
}

// A fake plugin sandbox: echoes back the executed `code` so we can assert the {id} round-trips.
function attachEchoExecutor(ws: WebSocket): void {
  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString())
    if (msg.type === 'run') {
      ws.send(JSON.stringify({ type: 'result', id: msg.id, ok: true, result: { echoed: msg.code } }))
    }
  })
}

test('run() throws FigmaBridgeNotConnectedError when no plugin is connected', async () => {
  assert.equal(figmaBridgeRelay.isPluginConnected(), false)
  await assert.rejects(() => figmaBridgeRelay.run('return 1'), FigmaBridgeNotConnectedError)
})

test('rejects a connection with a bad token', async () => {
  await assert.rejects(() => connectFakePlugin('wrong-token'))
  assert.equal(figmaBridgeRelay.isPluginConnected(), false)
})

test('round-trips a run() call to the connected plugin by id', async () => {
  const plugin = await connectFakePlugin(TOKEN)
  attachEchoExecutor(plugin)
  plugin.send(JSON.stringify({ type: 'hello', editor: 'figma' }))
  await new Promise((r) => setTimeout(r, 50))

  assert.equal(figmaBridgeRelay.isPluginConnected(), true)
  const outcome = await figmaBridgeRelay.run('return 1 + 1')
  assert.equal(outcome.ok, true)
  assert.deepEqual(outcome.result, { echoed: 'return 1 + 1' })

  plugin.close()
})

test('pending calls reject when the plugin disconnects', async () => {
  const plugin = await connectFakePlugin(TOKEN)
  // executor that never replies → the call is pending until the socket drops
  plugin.send(JSON.stringify({ type: 'hello', editor: 'figma' }))
  await new Promise((r) => setTimeout(r, 50))

  const pending = figmaBridgeRelay.run('return forever', 5_000)
  await new Promise((r) => setTimeout(r, 30))
  plugin.close()
  await assert.rejects(() => pending, /disconnected/)
})
