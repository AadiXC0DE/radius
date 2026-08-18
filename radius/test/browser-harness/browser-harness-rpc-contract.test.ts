import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { BrowserHarnessRpcServer } from '../../src/main/features/browser-harness/rpc/browser-harness-rpc-core.ts'

const repoRoot = join(import.meta.dirname, '../../..')

async function postRpc(url: string, token: string | null, body: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
}

test('browser harness RPC bridge requires auth and preserves JSON-RPC correlation', async () => {
  const calls: unknown[] = []
  const server = new BrowserHarnessRpcServer(async (payload) => {
    calls.push(payload)
    return { echoed: payload.method }
  })
  try {
    const config = await server.ensureStarted()
    const denied = await postRpc(config.url, null, {
      jsonrpc: '2.0',
      id: 'denied',
      method: 'browser_state',
    })
    assert.equal(denied.status, 401)
    assert.equal(calls.length, 0)

    const allowed = await postRpc(config.url, config.token, {
      jsonrpc: '2.0',
      id: 'request-1',
      method: 'browser_state',
      params: { input: {} },
    })
    assert.equal(allowed.status, 200)
    assert.deepEqual(await allowed.json(), {
      jsonrpc: '2.0',
      id: 'request-1',
      result: { echoed: 'browser_state' },
    })
    assert.deepEqual(calls, [{
      method: 'browser_state',
      params: { input: {} },
    }])
  } finally {
    server.close()
  }
})

test('browser harness RPC bridge returns structured errors instead of process exceptions', async () => {
  const server = new BrowserHarnessRpcServer(async () => {
    throw new Error('boom')
  })
  try {
    const config = await server.ensureStarted()
    const response = await postRpc(config.url, config.token, {
      jsonrpc: '2.0',
      id: 'request-2',
      method: 'browser_run',
    })

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32000,
        message: 'boom',
      },
    })
  } finally {
    server.close()
  }
})

test('browser harness RPC singleton delegates to the Electron-backed service', async () => {
  const source = await readFile(
    join(repoRoot, 'radius/src/main/features/browser-harness/rpc/browser-harness-rpc-server.ts'),
    'utf8',
  )

  assert.match(source, /new BrowserHarnessRpcServer/)
  assert.match(source, /browserHarnessService\.handleRpc/)
})

test('browser harness RPC transport sets timeout and propagates JSON-RPC errors', async () => {
  // The HTTP transport is the shared browser-use module; every out-of-process harness
  // (pi child process, external agent-harness worker) rides it.
  const source = await readFile(
    join(repoRoot, 'radius/src/main/lib/browser-use/rpc.ts'),
    'utf8',
  )

  assert.match(source, /const DEFAULT_RPC_TIMEOUT_MS = 35_000/)
  assert.match(source, /timeout: timeoutMs/)
  assert.match(source, /SLOW_RPC_METHOD_TIMEOUTS\[method\] \?\? DEFAULT_RPC_TIMEOUT_MS/)
  assert.match(source, /request\.destroy\(new Error\('Browser harness RPC request timed out\.'\)\)/)
  assert.match(source, /statusCode < 200 \|\| statusCode >= 300/)
  assert.match(source, /if \(parsed && parsed\.error\)/)
  assert.match(source, /reject\(new Error\(parsed\.error\.message \|\| 'Browser harness RPC failed\.'\)\)/)
  assert.match(source, /authorization: 'Bearer ' \+ endpointConfig\.token/)
})

test('Pi browser harness RPC client delegates to the shared transport with env endpoint', async () => {
  const source = await readFile(
    join(repoRoot, 'radius/src/main/lib/pi/runtime-extension/browser-harness/rpc-client.ts'),
    'utf8',
  )

  assert.match(source, /INSPECTOR_BROWSER_HARNESS_RPC_URL/)
  assert.match(source, /INSPECTOR_BROWSER_HARNESS_RPC_TOKEN/)
  assert.match(source, /from '\.\.\/\.\.\/\.\.\/browser-use\/rpc\.ts'/)
  assert.match(source, /readBrowserHarnessContext\(\)/)
})
