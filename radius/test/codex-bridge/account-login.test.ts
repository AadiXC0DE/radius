import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import {
  runCodexAppServerAccountLogin,
} from '../../src/main/lib/codex/account-login.ts'

class FakeCodexLoginClient extends EventEmitter {
  readonly requests: Array<{ method: string; params: unknown }> = []
  initialized = false
  closed = false
  loginStartResponse: Promise<unknown> | null = null
  onLoginStartRequest: (() => void) | null = null

  async initialize(): Promise<unknown> {
    this.initialized = true
    return {}
  }

  async request<T = unknown>(method: string, params?: unknown): Promise<T> {
    this.requests.push({ method, params })
    if (method === 'account/login/start') {
      this.onLoginStartRequest?.()
      if (this.loginStartResponse) return await this.loginStartResponse as T
      return {
        type: 'chatgpt',
        loginId: 'login-1',
        authUrl: 'https://auth.openai.com/oauth/authorize?state=test',
      } as T
    }
    if (method === 'account/login/cancel') {
      return { status: 'canceled' } as T
    }
    throw new Error(`Unexpected request ${method}`)
  }

  close(): void {
    this.closed = true
  }
}

test('Codex app-server account login opens returned auth URL and waits for completion', async () => {
  const client = new FakeCodexLoginClient()
  const openedUrls: string[] = []

  await runCodexAppServerAccountLogin({
    env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
    clientFactory: () => client,
    openExternal: async (url) => {
      openedUrls.push(url)
      queueMicrotask(() => {
        client.emit('notification', {
          method: 'account/login/completed',
          params: { loginId: 'login-1' },
        })
      })
    },
  })

  assert.equal(client.initialized, true)
  assert.equal(client.closed, true)
  assert.deepEqual(openedUrls, ['https://auth.openai.com/oauth/authorize?state=test'])
  assert.deepEqual(client.requests, [
    { method: 'account/login/start', params: { type: 'chatgpt' } },
  ])
})

test('Codex app-server account login cancels when opening the browser fails', async () => {
  const client = new FakeCodexLoginClient()

  await assert.rejects(
    () => runCodexAppServerAccountLogin({
      env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
      clientFactory: () => client,
      openExternal: async () => {
        throw new Error('browser opener unavailable')
      },
    }),
    /browser opener unavailable/,
  )

  assert.equal(client.closed, true)
  assert.deepEqual(client.requests, [
    { method: 'account/login/start', params: { type: 'chatgpt' } },
    { method: 'account/login/cancel', params: { loginId: 'login-1' } },
  ])
})

test('Codex app-server account login cancels on timeout', async () => {
  const client = new FakeCodexLoginClient()

  await assert.rejects(
    () => runCodexAppServerAccountLogin({
      env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
      timeoutMs: 1,
      clientFactory: () => client,
      openExternal: async () => {},
    }),
    /Codex login timed out/,
  )

  assert.equal(client.closed, true)
  assert.deepEqual(client.requests, [
    { method: 'account/login/start', params: { type: 'chatgpt' } },
    { method: 'account/login/cancel', params: { loginId: 'login-1' } },
  ])
})

test('Codex app-server account login cancels when its abort signal fires', async () => {
  const client = new FakeCodexLoginClient()
  const controller = new AbortController()

  await assert.rejects(
    () => runCodexAppServerAccountLogin({
      env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
      signal: controller.signal,
      clientFactory: () => client,
      openExternal: async () => {
        queueMicrotask(() => controller.abort())
      },
    }),
    (error) => error instanceof Error && error.name === 'AbortError',
  )

  assert.equal(client.closed, true)
  assert.deepEqual(client.requests, [
    { method: 'account/login/start', params: { type: 'chatgpt' } },
    { method: 'account/login/cancel', params: { loginId: 'login-1' } },
  ])
})

test('Codex app-server account login closes without opening a late login-start response', async () => {
  const client = new FakeCodexLoginClient()
  const controller = new AbortController()
  const openedUrls: string[] = []
  let resolveLoginStart: (value: unknown) => void = () => {}
  client.loginStartResponse = new Promise((resolve) => {
    resolveLoginStart = resolve
  })
  client.onLoginStartRequest = () => controller.abort()

  await assert.rejects(
    () => runCodexAppServerAccountLogin({
      env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
      signal: controller.signal,
      clientFactory: () => client,
      openExternal: async (url) => {
        openedUrls.push(url)
      },
    }),
    (error) => error instanceof Error && error.name === 'AbortError',
  )

  assert.equal(client.closed, true)
  assert.deepEqual(client.requests, [
    { method: 'account/login/start', params: { type: 'chatgpt' } },
  ])

  resolveLoginStart({
    type: 'chatgpt',
    loginId: 'late-login',
    authUrl: 'https://auth.openai.com/oauth/authorize?state=late',
  })
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.deepEqual(openedUrls, [])
})
