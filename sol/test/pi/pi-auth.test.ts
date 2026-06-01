import assert from 'node:assert/strict'
import { mkdtemp, stat } from 'node:fs/promises'
import { createServer, get, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'

import {
  clearPiOAuthProviderAuth,
  clearPiOpenAICodexAuth,
  createPiOpenAICodexCredentialsFromIdToken,
  getPiAuthPath,
  hasPiOAuthProviderAuth,
  hasPiOpenAICodexAuth,
  hasPiProviderAuth,
  loginToPiOpenAICodex,
  parsePiOpenAICodexAuthorizationInput,
  PI_OPENAI_API_PROVIDER_ID,
  PI_OPENAI_CODEX_PROVIDER_ID,
  readPiAuthFile,
  savePiOAuthProviderAuth,
  savePiOpenAICodexAuth,
  writePiAuthFile,
  __piOpenAICodexAuthTest,
} from '../../src/main/lib/pi/pi-auth.ts'

function credentials(overrides: Partial<OAuthCredentials> = {}): OAuthCredentials {
  return {
    access: 'access-token',
    refresh: 'refresh-token',
    expires: Date.now() + 60_000,
    accountId: 'chatgpt-account',
    ...overrides,
  }
}

function fakeJwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'none' })}.${encode(payload)}.signature`
}

async function tempAuthPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sol-pi-auth-'))
  return join(dir, 'nested', 'auth.json')
}

function listenOn(host: string, port = 0): Promise<{ server: Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer((_request, response) => {
      response.statusCode = 204
      response.end()
    })
    const onError = (error: Error) => {
      reject(error)
    }
    server.once('error', onError)
    server.listen(port, host, () => {
      server.off('error', onError)
      const address = server.address()
      if (!address || typeof address !== 'object') {
        reject(new Error('Missing test server address.'))
        return
      }
      resolve({ server, port: address.port })
    })
  })
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    if (!server.listening) {
      resolve()
      return
    }
    server.close(() => resolve())
  })
}

function requestUrl(url: string): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = get(url, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => {
        resolve({
          statusCode: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      })
    })
    request.on('error', reject)
  })
}

async function supportsDualLoopback(): Promise<boolean> {
  let first: { server: Server; port: number } | undefined
  let second: { server: Server; port: number } | undefined
  try {
    first = await listenOn('127.0.0.1')
    second = await listenOn('::1', first.port)
    return true
  } catch {
    return false
  } finally {
    if (second) await closeServer(second.server)
    if (first) await closeServer(first.server)
  }
}

function fakeListeningServer(): Server {
  let listening = true
  return {
    get listening() {
      return listening
    },
    close(callback?: () => void) {
      listening = false
      callback?.()
      return this
    },
  } as unknown as Server
}

test('Pi auth path resolves inside the Pi agent directory', () => {
  assert.equal(getPiAuthPath('/tmp/sol-pi-agent'), '/tmp/sol-pi-agent/auth.json')
})

test('saving ChatGPT OAuth credentials preserves other Pi providers', async () => {
  const authPath = await tempAuthPath()

  await writePiAuthFile({
    anthropic: {
      type: 'api_key',
      key: 'sk-ant-existing',
    },
  }, authPath)
  await savePiOpenAICodexAuth(credentials(), authPath)

  const auth = await readPiAuthFile(authPath)
  const chatgpt = auth[PI_OPENAI_CODEX_PROVIDER_ID]
  assert.equal(auth.anthropic?.type, 'api_key')
  assert.equal(chatgpt?.type, 'oauth')
  assert.equal(chatgpt?.type === 'oauth' ? chatgpt.access : undefined, 'access-token')
  assert.equal(chatgpt?.type === 'oauth' ? chatgpt.refresh : undefined, 'refresh-token')
  assert.equal(await hasPiOpenAICodexAuth(authPath), true)

  if (process.platform !== 'win32') {
    const mode = (await stat(authPath)).mode & 0o777
    assert.equal(mode, 0o600)
  }
})

test('clearing ChatGPT OAuth credentials removes only the ChatGPT entry', async () => {
  const authPath = await tempAuthPath()

  await writePiAuthFile({
    [PI_OPENAI_CODEX_PROVIDER_ID]: {
      type: 'oauth',
      ...credentials(),
    },
    anthropic: {
      type: 'api_key',
      key: 'sk-ant-existing',
    },
  }, authPath)

  await clearPiOpenAICodexAuth(authPath)

  const auth = await readPiAuthFile(authPath)
  assert.equal(auth[PI_OPENAI_CODEX_PROVIDER_ID], undefined)
  assert.equal(auth.anthropic?.type, 'api_key')
  assert.equal(await hasPiOpenAICodexAuth(authPath), false)
})

test('saving inference provider OAuth credentials targets the selected provider', async () => {
  const authPath = await tempAuthPath()

  await writePiAuthFile({
    [PI_OPENAI_CODEX_PROVIDER_ID]: {
      type: 'oauth',
      ...credentials({ access: 'codex-access' }),
    },
  }, authPath)

  await savePiOAuthProviderAuth('anthropic', credentials({ access: 'claude-access' }), authPath)

  let auth = await readPiAuthFile(authPath)
  assert.equal(auth[PI_OPENAI_CODEX_PROVIDER_ID]?.type === 'oauth' ? auth[PI_OPENAI_CODEX_PROVIDER_ID].access : undefined, 'codex-access')
  assert.equal(auth.anthropic?.type === 'oauth' ? auth.anthropic.access : undefined, 'claude-access')
  assert.equal(await hasPiOAuthProviderAuth('anthropic', authPath), true)

  await clearPiOAuthProviderAuth('anthropic', authPath)
  auth = await readPiAuthFile(authPath)
  assert.equal(auth.anthropic, undefined)
  assert.equal(await hasPiOpenAICodexAuth(authPath), true)
})

test('configured provider auth accepts API key fallback while OAuth check stays strict', async () => {
  const authPath = await tempAuthPath()

  await writePiAuthFile({
    [PI_OPENAI_CODEX_PROVIDER_ID]: {
      type: 'api_key',
      key: 'sk-openai-codex-existing',
    },
  }, authPath)

  assert.equal(await hasPiProviderAuth(PI_OPENAI_CODEX_PROVIDER_ID, authPath), true)
  assert.equal(await hasPiOpenAICodexAuth(authPath), true)
  assert.equal(await hasPiOAuthProviderAuth(PI_OPENAI_CODEX_PROVIDER_ID, authPath), false)
})

test('OpenAI API provider auth accepts runtime OPENAI_API_KEY', async () => {
  const authPath = await tempAuthPath()
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'sk-test-openai-provider-key'

  try {
    assert.equal(await hasPiProviderAuth(PI_OPENAI_API_PROVIDER_ID, authPath), true)
    assert.equal(await hasPiOAuthProviderAuth(PI_OPENAI_API_PROVIDER_ID, authPath), false)
  } finally {
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
  }
})

test('OpenAI Codex callback server uses preferred port when both loopbacks bind', async (t) => {
  if (!await supportsDualLoopback()) {
    t.skip('dual loopback binding is unavailable on this host')
    return
  }

  const probe = await listenOn('127.0.0.1')
  const preferredPort = probe.port
  await closeServer(probe.server)

  const server = await __piOpenAICodexAuthTest.startPiOpenAICodexLocalServer('expected-state', {
    preferredPort,
  })
  try {
    assert.equal(server.port, preferredPort)
    assert.equal(server.redirectUri, __piOpenAICodexAuthTest.createPiOpenAICodexRedirectUri(preferredPort))
    assert.equal(server.usedFallbackPort, false)
    assert.deepEqual(server.boundHosts.sort(), ['127.0.0.1', '::1'])
  } finally {
    server.close()
  }
})

test('OpenAI Codex callback server keeps preferred port when one loopback host is occupied', async (t) => {
  if (!await supportsDualLoopback()) {
    t.skip('dual loopback binding is unavailable on this host')
    return
  }

  const blocker = await listenOn('127.0.0.1')
  const server = await __piOpenAICodexAuthTest.startPiOpenAICodexLocalServer('expected-state', {
    preferredPort: blocker.port,
  })
  try {
    assert.equal(server.usedFallbackPort, false)
    assert.equal(server.port, blocker.port)
    assert.equal(server.redirectUri, __piOpenAICodexAuthTest.createPiOpenAICodexRedirectUri(blocker.port))
    assert.deepEqual(server.boundHosts, ['::1'])
    assert.equal(server.bindFailures.some((failure) => failure.host === '127.0.0.1'), true)
  } finally {
    server.close()
    await closeServer(blocker.server)
  }
})

test('OpenAI Codex callback server retries dynamic bind when preferred port fails on every host', async () => {
  const preferredPort = 49_998
  let nextDynamicPort = 61_000
  let simulatedSecondHostFailures = 0

  __piOpenAICodexAuthTest.setCallbackListenForTesting(async (_createCallbackServer, host, port) => {
    if (port === preferredPort) {
      return {
        host,
        port,
        code: 'EADDRINUSE',
        error: 'simulated preferred-port conflict',
      }
    }

    if (host === '127.0.0.1' && port === 0) {
      const selectedPort = nextDynamicPort
      nextDynamicPort += 1
      return {
        host,
        port: selectedPort,
        server: fakeListeningServer(),
      }
    }

    if (host === '::1' && port === 61_000 && simulatedSecondHostFailures === 0) {
      simulatedSecondHostFailures += 1
      return {
        host,
        port,
        code: 'EADDRINUSE',
        error: 'simulated dynamic-port race',
      }
    }

    return {
      host,
      port,
      server: fakeListeningServer(),
    }
  })

  try {
    const server = await __piOpenAICodexAuthTest.startPiOpenAICodexLocalServer('expected-state', {
      preferredPort,
    })
    try {
      assert.equal(server.usedFallbackPort, true)
      assert.equal(server.port, 61_001)
      assert.equal(server.bindFailures.some((failure) => failure.host === '::1' && failure.port === 61_000), true)
      assert.equal(simulatedSecondHostFailures, 1)
    } finally {
      server.close()
    }
  } finally {
    __piOpenAICodexAuthTest.setCallbackListenForTesting(null)
  }
})

test('OpenAI Codex callback server reports a clear error when no dual-loopback port binds', async () => {
  await assert.rejects(
    __piOpenAICodexAuthTest.startPiOpenAICodexLocalServer('expected-state', {
      hosts: ['203.0.113.1', '203.0.113.2'],
      preferredPort: 49_997,
      dynamicPortAttempts: 1,
    }),
    /dual-loopback localhost port/,
  )
})

test('OpenAI Codex callback parser accepts authorization-code redirects', () => {
  const result = parsePiOpenAICodexAuthorizationInput('http://localhost:32123/auth/callback?code=abc123&state=expected', 'expected')
  assert.deepEqual(result, { type: 'code', code: 'abc123' })
})

test('OpenAI Codex callback parser accepts simplified id-token success redirects', () => {
  const idToken = fakeJwt({
    exp: 4_102_444_800,
    'https://api.openai.com/auth': {
      chatgpt_account_id: 'chatgpt-account',
    },
  })

  const result = parsePiOpenAICodexAuthorizationInput(`http://localhost:45678/success?id_token=${idToken}`, 'expected')
  assert.deepEqual(result, { type: 'id_token', idToken })

  const credentials = createPiOpenAICodexCredentialsFromIdToken(idToken)
  assert.equal(credentials.access, idToken)
  assert.equal(credentials.refresh, idToken)
  assert.equal(credentials.accountId, 'chatgpt-account')
  assert.equal(credentials.expires, 4_102_444_800_000)
})

test('OpenAI Codex callback parser rejects mismatched authorization state', () => {
  assert.throws(
    () => parsePiOpenAICodexAuthorizationInput('http://localhost:32123/auth/callback?code=abc123&state=wrong', 'expected'),
    /State mismatch/,
  )
})

test('OpenAI Codex authorization URL matches bundled Pi OAuth parameters', async () => {
  const flow = await __piOpenAICodexAuthTest.createPiOpenAICodexAuthorizationFlow(
    'expected-state',
    'http://localhost:1455/auth/callback',
  )
  const url = new URL(flow.url)

  assert.equal(url.origin, 'https://auth.openai.com')
  assert.equal(url.pathname, '/oauth/authorize')
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('client_id'), 'app_EMoamEEZ73f0CkXaXp7hrann')
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:1455/auth/callback')
  assert.equal(url.searchParams.get('scope'), 'openid profile email offline_access')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('state'), 'expected-state')
  assert.equal(url.searchParams.get('id_token_add_organizations'), 'true')
  assert.equal(url.searchParams.get('codex_cli_simplified_flow'), 'true')
  assert.equal(url.searchParams.get('originator'), 'pi')
})

test('OpenAI Codex login keeps preferred callback port and exchanges the same redirect URI when one host is occupied', async (t) => {
  if (!await supportsDualLoopback()) {
    t.skip('dual loopback binding is unavailable on this host')
    return
  }

  const authPath = await tempAuthPath()
  const blocker = await listenOn('127.0.0.1')
  const originalFetch = globalThis.fetch
  let redirectUriFromAuthorize: string | null = null
  let redirectUriFromTokenExchange: string | null = null

  globalThis.fetch = (async (_url, init) => {
    const body = init?.body
    assert.ok(body instanceof URLSearchParams)
    redirectUriFromTokenExchange = body.get('redirect_uri')
    assert.equal(redirectUriFromTokenExchange, redirectUriFromAuthorize)
    assert.equal(redirectUriFromTokenExchange, __piOpenAICodexAuthTest.createPiOpenAICodexRedirectUri(blocker.port))

    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        access_token: fakeJwt({
          exp: Math.floor(Date.now() / 1000) + 3_600,
          'https://api.openai.com/auth': {
            chatgpt_account_id: 'chatgpt-account',
          },
        }),
        refresh_token: 'refresh-token',
        expires_in: 3_600,
      }),
      text: async () => '',
    } as Response
  }) as typeof fetch

  try {
    await loginToPiOpenAICodex({
      authPath,
      callbackServerOptions: {
        preferredPort: blocker.port,
      },
      timeoutMs: 5_000,
      openExternal: async (authorizeUrl) => {
        const url = new URL(authorizeUrl)
        redirectUriFromAuthorize = url.searchParams.get('redirect_uri')
        const state = url.searchParams.get('state')
        assert.ok(redirectUriFromAuthorize)
        assert.ok(state)
        assert.equal(redirectUriFromAuthorize, __piOpenAICodexAuthTest.createPiOpenAICodexRedirectUri(blocker.port))

        const callbackUrl = new URL(redirectUriFromAuthorize)
        callbackUrl.searchParams.set('code', 'mock-authorization-code')
        callbackUrl.searchParams.set('state', state)
        const response = await requestUrl(`http://[::1]:${callbackUrl.port}${callbackUrl.pathname}${callbackUrl.search}`)
        assert.equal(response.statusCode, 200)
      },
      onPrompt: async () => '',
    })

    const auth = await readPiAuthFile(authPath)
    const codex = auth[PI_OPENAI_CODEX_PROVIDER_ID]
    assert.equal(codex?.type, 'oauth')
    assert.equal(codex?.type === 'oauth' ? codex.accountId : undefined, 'chatgpt-account')
    assert.equal(redirectUriFromTokenExchange, redirectUriFromAuthorize)
  } finally {
    globalThis.fetch = originalFetch
    await closeServer(blocker.server)
  }
})
