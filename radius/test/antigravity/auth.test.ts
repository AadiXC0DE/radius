import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import test from 'node:test'

import { runAcpLogin } from '../../src/main/lib/agent-runtime/acp-login.ts'

function runAntigravityLogin(signal: AbortSignal | undefined, spawnAcp: (signal: AbortSignal) => ReturnType<typeof startAcpPeer>) {
  return runAcpLogin({
    label: 'Antigravity',
    signal,
    spawn: spawnAcp,
    requestErrorMessage: () => 'Antigravity sign-in failed.',
  })
}

function startAcpPeer(mode: 'success' | 'unsupported' | 'failure' | 'waiting', signal?: AbortSignal, failure?: string) {
  return spawn(process.execPath, ['--input-type=module', '-e', `
    import { createInterface } from 'node:readline'
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line)
      if (method === 'initialize') {
        const authMethods = process.argv[1] === 'unsupported' ? [] : [
          { id: 'oauth-personal', name: 'Log in with Google' },
        ]
        console.log(JSON.stringify({
          jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion, authMethods },
        }))
      } else if (method === 'authenticate' && params.methodId === 'oauth-personal') {
        if (process.argv[1] === 'waiting') {
          process.stderr.write('waiting for browser callback')
          continue
        }
        const reply = process.argv[1] === 'failure'
          ? { error: { code: -32000, message: process.argv[2] } }
          : { result: {} }
        console.log(JSON.stringify({ jsonrpc: '2.0', id, ...reply }))
      } else {
        process.exit(1)
      }
    }
  `, mode, failure ?? 'internal authentication details'], { stdio: ['pipe', 'pipe', 'pipe'], signal })
}

test('Antigravity sign-in waits for native authentication and reports a rejected request', async () => {
  await runAntigravityLogin(undefined, signal => startAcpPeer('success', signal))
  await assert.rejects(
    runAntigravityLogin(undefined, signal => startAcpPeer('unsupported', signal)),
    /cannot start Google sign-in/,
  )
  await assert.rejects(
    runAntigravityLogin(undefined, signal => startAcpPeer('failure', signal)),
    { message: 'Antigravity sign-in failed.' },
  )
})

test('canceling Antigravity sign-in closes its process and leaves the next attempt usable', { timeout: 10_000 }, async () => {
  const controller = new AbortController()
  let browserReady: Promise<unknown[]> | undefined
  let peerExited: Promise<unknown[]> | undefined
  const login = runAntigravityLogin(controller.signal, (signal) => {
    const peer = startAcpPeer('waiting', signal)
    peerExited = new Promise((resolve) => peer.once('close', (...args) => resolve(args)))
    browserReady = once(peer.stderr, 'data')
    return peer
  })
  assert(browserReady)
  await browserReady
  controller.abort()
  const retry = runAntigravityLogin(undefined, (signal) => startAcpPeer('success', signal))
  await assert.rejects(login, { name: 'AbortError' })
  await retry
  assert(peerExited)
  await peerExited
})
