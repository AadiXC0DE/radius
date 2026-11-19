import assert from 'node:assert/strict'
import test from 'node:test'

import {
  codexAccountNeedsOpenAiLogin,
  refreshCodexAppServerAccountInfo,
} from '../../src/main/lib/codex/account-info.ts'
import type {
  CodexAppServerClientOptions,
} from '../../src/main/lib/codex/app-server-client.ts'

class FakeCodexMetadataClient {
  readonly requests: Array<{ method: string; params: unknown }> = []
  initialized = false
  closed = false

  constructor(
    private readonly responses: Record<string, unknown>,
    private readonly failures: Record<string, Error> = {},
  ) {}

  async initialize(): Promise<unknown> {
    this.initialized = true
    return {}
  }

  async request<T = unknown>(method: string, params?: unknown): Promise<T> {
    this.requests.push({ method, params })
    const failure = this.failures[method]
    if (failure) throw failure
    return this.responses[method] as T
  }

  close(): void {
    this.closed = true
  }
}

test('Codex app-server account probe reads account info and resolved model provider', async () => {
  let client: FakeCodexMetadataClient | undefined
  let clientOptions: CodexAppServerClientOptions | undefined

  const info = await refreshCodexAppServerAccountInfo({
    cwd: '/tmp/project',
    env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
    model: 'gpt-test',
    clientFactory: (options) => {
      clientOptions = options
      client = new FakeCodexMetadataClient({
        'account/read': {
          account: {
            type: 'chatgpt',
            email: 'q@example.test',
            planType: 'plus',
          },
        },
        'thread/start': {
          thread: { id: 'thread-1' },
          runtimeMetadata: { modelProvider: 'openai' },
        },
      })
      return client
    },
  })

  assert.deepEqual(info, {
    accountType: 'chatgpt',
    email: 'q@example.test',
    planType: 'plus',
    modelProvider: 'openai',
  })
  assert.equal(client?.initialized, true)
  assert.equal(client?.closed, true)
  assert.equal(clientOptions?.cwd, '/tmp/project')
  assert.equal(clientOptions?.env?.CODEX_HOME, '/tmp/codex-home')
  assert.deepEqual(client?.requests.map((request) => request.method), [
    'account/read',
    'thread/start',
  ])
  assert.deepEqual(client?.requests[1]?.params, {
    model: 'gpt-test',
    cwd: '/tmp/project',
    serviceTier: null,
    approvalPolicy: 'never',
    sandbox: 'danger-full-access',
    persistExtendedHistory: false,
  })
})

test('Codex app-server account probe reports custom provider from thread metadata', async () => {
  let client: FakeCodexMetadataClient | undefined

  const info = await refreshCodexAppServerAccountInfo({
    cwd: '/tmp/project',
    env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
    clientFactory: () => {
      client = new FakeCodexMetadataClient({
        'thread/start': {
          runtimeMetadata: { modelProvider: 'azure' },
        },
      }, {
        'account/read': new Error('account metadata unavailable'),
      })
      return client
    },
  })

  assert.deepEqual(info, {
    modelProvider: 'azure',
  })
  assert.equal(client?.closed, true)
})

test('Codex app-server account probe falls back to account info when provider probe fails', async () => {
  const info = await refreshCodexAppServerAccountInfo({
    cwd: '/tmp/project',
    env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
    clientFactory: () => new FakeCodexMetadataClient({
      'account/read': {
        account: {
          type: 'apiKey',
        },
      },
    }, {
      'thread/start': new Error('missing provider'),
    }),
  })

  assert.deepEqual(info, {
    accountType: 'apiKey',
  })
})

test('Codex app-server account probe reports a signed-out user without starting a thread', async () => {
  let client: FakeCodexMetadataClient | undefined

  // What Codex 0.164.0 answers on a machine that has never signed in. Starting
  // a thread there succeeds, so it must not be read as proof of a connection.
  const info = await refreshCodexAppServerAccountInfo({
    cwd: '/tmp/project',
    env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
    clientFactory: () => {
      client = new FakeCodexMetadataClient({
        'account/read': { account: null, requiresOpenaiAuth: true, workspaceRouting: null },
        'thread/start': {
          thread: { id: 'thread-1' },
          modelProvider: 'openai',
        },
      })
      return client
    },
  })

  assert.deepEqual(info, { requiresOpenaiAuth: true })
  assert.equal(codexAccountNeedsOpenAiLogin(info), true)
  assert.deepEqual(client?.requests.map((request) => request.method), ['account/read'])
  assert.equal(client?.closed, true)
})

test('Codex app-server account probe keeps a config.toml provider that needs no OpenAI login', async () => {
  const info = await refreshCodexAppServerAccountInfo({
    cwd: '/tmp/project',
    env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
    clientFactory: () => new FakeCodexMetadataClient({
      'account/read': { account: null, requiresOpenaiAuth: false },
      'thread/start': {
        runtimeMetadata: { modelProvider: 'azure-openai' },
      },
    }),
  })

  assert.deepEqual(info, { requiresOpenaiAuth: false, modelProvider: 'azure-openai' })
  assert.equal(codexAccountNeedsOpenAiLogin(info), false)
})

test('Codex app-server account probe still fails when a config.toml provider cannot start a thread', async () => {
  await assert.rejects(
    () => refreshCodexAppServerAccountInfo({
      cwd: '/tmp/project',
      env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
      clientFactory: () => new FakeCodexMetadataClient({
        'account/read': { account: null, requiresOpenaiAuth: false },
      }, {
        'thread/start': new Error('missing provider'),
      }),
    }),
    /missing provider/,
  )
})

test('a Codex account never needs an OpenAI login, whatever the provider flag says', () => {
  assert.equal(codexAccountNeedsOpenAiLogin({ accountType: 'chatgpt', requiresOpenaiAuth: true }), false)
  assert.equal(codexAccountNeedsOpenAiLogin({ modelProvider: 'azure' }), false)
})

test('Codex account status probes do not install a missing runtime', async () => {
  let resolutionAttempts = 0

  await assert.rejects(
    () => refreshCodexAppServerAccountInfo({
      cwd: '/tmp/project',
      env: { BROWSER_SHELL_USER_CODEX_HOME: '/tmp/codex-home' },
      commandResolver: async () => {
        resolutionAttempts += 1
        return null
      },
    }),
    /not installed yet/,
  )
  assert.equal(resolutionAttempts, 1)
})
