import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, get, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import {
  PI_AZURE_OPENAI_PROVIDER_ID,
  PI_INFERENCE_PROVIDERS,
  type PiInferenceProviderId,
} from '../../src/shared/pi/inference-providers.ts'

import {
  clearPiOAuthProviderAuth,
  clearPiOpenAICodexAuth,
  createPiOpenAICodexCredentialsFromIdToken,
  ensurePiModelsConfigFile,
  ensurePiProviderAuthConfig,
  ensurePiProviderModelsConfig,
  getLegacyPiAgentDir,
  getPiAgentDir,
  getPiAzureOpenAIDeploymentNameMap,
  getPiAuthPath,
  getPiModelsPath,
  getPiProviderCredentialAuthStatus,
  getPiProviderAuthStatus,
  hasPiOAuthProviderAuth,
  hasPiOpenAICodexAuth,
  hasPiProviderAuth,
  loginToPiAnthropicOAuth,
  loginToPiOpenAICodex,
  migrateLegacyPiAgentConfigIfNeeded,
  parsePiAnthropicAuthorizationInput,
  parsePiOpenAICodexAuthorizationInput,
  PI_ANTHROPIC_PROVIDER_ID,
  PI_OPENAI_API_PROVIDER_ID,
  PI_OPENAI_CODEX_PROVIDER_ID,
  readPiAuthFile,
  refreshPiOAuthProviderAuth,
  requestClaudeCodeLongLivedToken,
  savePiOAuthProviderAuth,
  savePiOpenAICodexAuth,
  savePiProviderApiKey,
  writePiAuthFile,
  __piAnthropicAuthTest,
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

function stripJsonCommentsForTest(input: string): string {
  return input
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function parseModelsJsonForTest<T>(input: string): T {
  return JSON.parse(stripJsonCommentsForTest(input)) as T
}

async function tempAuthPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'radius-pi-auth-'))
  return join(dir, 'nested', 'auth.json')
}

async function withEnv<T>(
  updates: Record<string, string | undefined>,
  run: () => T | Promise<T>,
): Promise<T> {
  const previous = new Map<string, string | undefined>()
  for (const [key, value] of Object.entries(updates)) {
    previous.set(key, process.env[key])
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }

  try {
    return await run()
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  }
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
  assert.equal(getPiAuthPath('/tmp/radius-pi-agent'), '/tmp/radius-pi-agent/auth.json')
})

test('Pi agent directory defaults inside Radius Browser home unless explicitly overridden', async () => {
  const radiusHome = await mkdtemp(join(tmpdir(), 'radius-browser-home-'))
  const explicitAgentDir = join(radiusHome, 'explicit-pi-agent')

  await withEnv({
    PI_CODING_AGENT_DIR: undefined,
    RADIUS_HOME: radiusHome,
  }, () => {
    assert.equal(getPiAgentDir(), join(radiusHome, 'pi', 'agent'))
    assert.equal(getPiAuthPath(), join(radiusHome, 'pi', 'agent', 'auth.json'))
    assert.equal(getPiModelsPath(), join(radiusHome, 'pi', 'agent', 'models.json'))
  })

  await withEnv({
    PI_CODING_AGENT_DIR: explicitAgentDir,
    RADIUS_HOME: radiusHome,
  }, () => {
    assert.equal(getPiAgentDir(), explicitAgentDir)
    assert.equal(getPiAuthPath(), join(explicitAgentDir, 'auth.json'))
  })
})

test('legacy Pi auth and models config migrate into Radius Browser home', async () => {
  const radiusHome = await mkdtemp(join(tmpdir(), 'radius-browser-home-'))
  const legacyAgentDir = await mkdtemp(join(tmpdir(), 'legacy-pi-agent-'))
  const legacyAuth = `${JSON.stringify({
    [PI_OPENAI_CODEX_PROVIDER_ID]: {
      type: 'oauth',
      ...credentials(),
    },
  }, null, 2)}\n`
  const legacyModels = `${JSON.stringify({
    providers: {
      [PI_OPENAI_API_PROVIDER_ID]: {
        apiKey: 'OPENAI_API_KEY',
      },
    },
  }, null, 2)}\n`

  await writeFile(join(legacyAgentDir, 'auth.json'), legacyAuth)
  await writeFile(join(legacyAgentDir, 'models.json'), legacyModels)

  await withEnv({
    PI_CODING_AGENT_DIR: undefined,
    RADIUS_HOME: radiusHome,
  }, async () => {
    migrateLegacyPiAgentConfigIfNeeded({ legacyAgentDir })

    const targetAgentDir = join(radiusHome, 'pi', 'agent')
    assert.equal(await readFile(join(targetAgentDir, 'auth.json'), 'utf8'), legacyAuth)
    assert.equal(await readFile(join(targetAgentDir, 'models.json'), 'utf8'), legacyModels)
    assert.notEqual(getLegacyPiAgentDir(), targetAgentDir)
  })
})

test('ensurePiModelsConfigFile migrates legacy models before creating fallback config', async () => {
  const home = await mkdtemp(join(tmpdir(), 'radius-home-'))
  const radiusHome = await mkdtemp(join(tmpdir(), 'radius-browser-home-'))
  const legacyAgentDir = join(home, '.pi', 'agent')
  const legacyModels = `${JSON.stringify({
    providers: {
      [PI_OPENAI_API_PROVIDER_ID]: {
        apiKey: 'OPENAI_API_KEY',
      },
    },
  }, null, 2)}\n`

  await mkdir(legacyAgentDir, { recursive: true })
  await writeFile(join(legacyAgentDir, 'models.json'), legacyModels)

  await withEnv({
    HOME: home,
    PI_CODING_AGENT_DIR: undefined,
    RADIUS_HOME: radiusHome,
  }, async () => {
    const modelsPath = getPiModelsPath()
    assert.equal(await ensurePiModelsConfigFile(), modelsPath)
    assert.equal(await readFile(modelsPath, 'utf8'), legacyModels)
  })
})

test('legacy Pi config migration skips individual copy failures', async () => {
  const radiusHome = await mkdtemp(join(tmpdir(), 'radius-browser-home-'))
  const legacyAgentDir = await mkdtemp(join(tmpdir(), 'legacy-pi-agent-'))
  const legacyModels = `${JSON.stringify({
    providers: {
      [PI_OPENAI_API_PROVIDER_ID]: {
        apiKey: 'OPENAI_API_KEY',
      },
    },
  }, null, 2)}\n`

  await mkdir(join(legacyAgentDir, 'auth.json'))
  await writeFile(join(legacyAgentDir, 'models.json'), legacyModels)

  await withEnv({
    PI_CODING_AGENT_DIR: undefined,
    RADIUS_HOME: radiusHome,
  }, async () => {
    migrateLegacyPiAgentConfigIfNeeded({ legacyAgentDir })

    const targetAgentDir = join(radiusHome, 'pi', 'agent')
    await assert.rejects(readFile(join(targetAgentDir, 'auth.json'), 'utf8'))
    assert.equal(await readFile(join(targetAgentDir, 'models.json'), 'utf8'), legacyModels)
  })
})

test('legacy Pi config migration retries after copy failures', async () => {
  const radiusHome = await mkdtemp(join(tmpdir(), 'radius-browser-home-'))
  const legacyAgentDir = await mkdtemp(join(tmpdir(), 'legacy-pi-agent-'))
  const legacyAuth = `${JSON.stringify({
    [PI_OPENAI_CODEX_PROVIDER_ID]: {
      type: 'oauth',
      ...credentials(),
    },
  }, null, 2)}\n`

  await mkdir(join(legacyAgentDir, 'auth.json'))

  await withEnv({
    PI_CODING_AGENT_DIR: undefined,
    RADIUS_HOME: radiusHome,
  }, async () => {
    migrateLegacyPiAgentConfigIfNeeded({ legacyAgentDir })
    const targetAgentDir = join(radiusHome, 'pi', 'agent')
    await assert.rejects(readFile(join(targetAgentDir, 'auth.json'), 'utf8'))

    await rm(join(legacyAgentDir, 'auth.json'), { recursive: true })
    await writeFile(join(legacyAgentDir, 'auth.json'), legacyAuth)
    migrateLegacyPiAgentConfigIfNeeded({ legacyAgentDir })

    assert.equal(await readFile(join(targetAgentDir, 'auth.json'), 'utf8'), legacyAuth)
  })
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
  assert.deepEqual(await getPiProviderAuthStatus('anthropic', authPath), {
    connected: true,
    source: 'auth-file',
    credentialType: 'oauth',
  })

  await clearPiOAuthProviderAuth('anthropic', authPath)
  auth = await readPiAuthFile(authPath)
  assert.equal(auth.anthropic, undefined)
  assert.equal(await hasPiOpenAICodexAuth(authPath), true)
})

test('saving API key provider auth writes auth.json and prioritizes the selected provider', async () => {
  const authPath = await tempAuthPath()

  await writePiAuthFile({
    deepseek: {
      type: 'api_key',
      key: 'sk-deepseek-existing',
    },
  }, authPath)

  await savePiProviderApiKey(PI_OPENAI_API_PROVIDER_ID, '  sk-openai-nux  ', authPath)

  const auth = await readPiAuthFile(authPath)
  assert.deepEqual(Object.keys(auth), [PI_OPENAI_API_PROVIDER_ID, 'deepseek'])
  assert.deepEqual(auth[PI_OPENAI_API_PROVIDER_ID], {
    type: 'api_key',
    key: 'sk-openai-nux',
  })
  assert.equal(auth.deepseek?.type === 'api_key' ? auth.deepseek.key : undefined, 'sk-deepseek-existing')
  assert.deepEqual(await getPiProviderAuthStatus(PI_OPENAI_API_PROVIDER_ID, authPath), {
    connected: true,
    source: 'auth-file',
    credentialType: 'api-key',
  })
})

test('saving Anthropic API key auth selects the Claude API-key credential path', async () => {
  const authPath = await tempAuthPath()

  await writePiAuthFile({
    [PI_ANTHROPIC_PROVIDER_ID]: {
      type: 'oauth',
      ...credentials({ access: 'claude-oauth-access' }),
    },
  }, authPath)

  await savePiProviderApiKey(PI_ANTHROPIC_PROVIDER_ID, 'sk-anthropic-nux', authPath)

  const auth = await readPiAuthFile(authPath)
  assert.deepEqual(auth[PI_ANTHROPIC_PROVIDER_ID], {
    type: 'api_key',
    key: 'sk-anthropic-nux',
  })
  assert.deepEqual(await getPiProviderAuthStatus(PI_ANTHROPIC_PROVIDER_ID, authPath), {
    connected: true,
    source: 'auth-file',
    credentialType: 'api-key',
  })
  assert.deepEqual(await getPiProviderCredentialAuthStatus(PI_ANTHROPIC_PROVIDER_ID, 'api-key', authPath), {
    connected: true,
    source: 'auth-file',
    credentialType: 'api-key',
  })
  assert.deepEqual(await getPiProviderCredentialAuthStatus(PI_ANTHROPIC_PROVIDER_ID, 'oauth', authPath), {
    connected: false,
    source: 'none',
    credentialType: 'none',
  })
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
    assert.deepEqual(await getPiProviderAuthStatus(PI_OPENAI_API_PROVIDER_ID, authPath), {
      connected: true,
      source: 'environment',
      credentialType: 'api-key',
    })
    assert.equal(await hasPiOAuthProviderAuth(PI_OPENAI_API_PROVIDER_ID, authPath), false)
  } finally {
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
  }
})

test('provider auth config files are editable Pi auth and models.json files', async () => {
  const authPath = await tempAuthPath()
  const modelsPath = getPiModelsPath(dirname(authPath))

  assert.equal(await ensurePiProviderAuthConfig('deepseek', authPath), authPath)
  let auth = await readPiAuthFile(authPath)
  assert.deepEqual(auth.deepseek, { type: 'api_key', key: '' })
  assert.deepEqual(await getPiProviderAuthStatus('deepseek', authPath), {
    connected: false,
    source: 'none',
    credentialType: 'none',
  })

  auth.deepseek = { type: 'api_key', key: 'sk-deepseek' }
  await writePiAuthFile(auth, authPath)
  assert.deepEqual(await getPiProviderAuthStatus('deepseek', authPath), {
    connected: true,
    source: 'auth-file',
    credentialType: 'api-key',
  })

  const existingAuth = {
    xai: { type: 'api_key' as const, key: 'sk-xai' },
    deepseek: { type: 'api_key' as const, key: 'sk-deepseek' },
  }
  await writePiAuthFile(existingAuth, authPath)
  assert.equal(await ensurePiProviderAuthConfig('deepseek', authPath), authPath)
  auth = await readPiAuthFile(authPath)
  assert.deepEqual(auth, existingAuth)

  await clearPiOAuthProviderAuth('deepseek', authPath)
  auth = await readPiAuthFile(authPath)
  assert.equal(auth.deepseek, undefined)

  assert.equal(await ensurePiModelsConfigFile(modelsPath), modelsPath)
  await writeFile(modelsPath, `${JSON.stringify({
    providers: {
      deepseek: {
        apiKey: 'DEEPSEEK_API_KEY',
        models: [{ id: 'deepseek-chat' }],
      },
      'azure-openai-responses': {
        apiKey: 'AZURE_OPENAI_API_KEY',
        headers: {},
      },
    },
  }, null, 2)}\n`)

  assert.equal(await ensurePiProviderModelsConfig('deepseek', modelsPath), modelsPath)

  assert.deepEqual(await getPiProviderAuthStatus('deepseek', authPath), {
    connected: true,
    source: 'models-json',
    credentialType: 'api-key',
  })

  const modelsJson = parseModelsJsonForTest<{ providers?: Record<string, unknown> }>(
    await readFile(modelsPath, 'utf8'),
  )
  assert.ok(modelsJson.providers?.deepseek)
  assert.deepEqual(Object.keys(modelsJson.providers ?? {}), ['deepseek', 'azure-openai-responses'])
})

test('Anthropic OAuth and API key auth statuses are reported separately', async () => {
  const authPath = await tempAuthPath()
  const modelsPath = getPiModelsPath(dirname(authPath))

  await writePiAuthFile({
    anthropic: { type: 'oauth', ...credentials({ access: 'claude-access' }) },
  }, authPath)
  await ensurePiModelsConfigFile(modelsPath)
  await writeFile(modelsPath, `${JSON.stringify({
    providers: {
      'azure-openai-responses': {
        apiKey: 'AZURE_OPENAI_API_KEY',
        headers: {},
      },
      anthropic: {
        apiKey: 'ANTHROPIC_API_KEY',
        headers: {},
      },
    },
  }, null, 2)}\n`)
  assert.equal(await ensurePiProviderModelsConfig('anthropic', modelsPath), modelsPath)

  assert.deepEqual(await getPiProviderAuthStatus('anthropic', authPath), {
    connected: true,
    source: 'auth-file',
    credentialType: 'oauth',
  })
  assert.deepEqual(await getPiProviderCredentialAuthStatus('anthropic', 'oauth', authPath), {
    connected: true,
    source: 'auth-file',
    credentialType: 'oauth',
  })
  assert.deepEqual(await getPiProviderCredentialAuthStatus('anthropic', 'api-key', authPath), {
    connected: true,
    source: 'models-json',
    credentialType: 'api-key',
  })
  const modelsJson = parseModelsJsonForTest<{ providers?: Record<string, unknown> }>(
    await readFile(modelsPath, 'utf8'),
  )
  assert.deepEqual(Object.keys(modelsJson.providers ?? {}), ['azure-openai-responses', 'anthropic'])
})

test('provider-specific config helpers surface every API-key provider first', async () => {
  const apiKeyProviders = PI_INFERENCE_PROVIDERS.filter((provider) => provider.authKind === 'api-key')
  const fallbackProvider = 'openai' as PiInferenceProviderId
  const alternateProvider = 'deepseek' as PiInferenceProviderId

  for (const provider of apiKeyProviders) {
    const authPath = await tempAuthPath()
    const modelsPath = getPiModelsPath(dirname(authPath))
    const distractorProvider = provider.id === fallbackProvider ? alternateProvider : fallbackProvider

    const existingAuth = {
      [distractorProvider]: { type: 'api_key' as const, key: 'sk-distractor' },
    }
    await writePiAuthFile(existingAuth, authPath)
    assert.equal(await ensurePiProviderAuthConfig(provider.id, authPath), authPath)
    const auth = await readPiAuthFile(authPath)
    assert.deepEqual(auth, {
      [provider.id]: { type: 'api_key', key: '' },
      ...existingAuth,
    })

    await ensurePiModelsConfigFile(modelsPath)
    await writeFile(modelsPath, `${JSON.stringify({
      providers: {
        [distractorProvider]: {
          apiKey: 'DISTRACTOR_API_KEY',
          headers: {},
        },
      },
    }, null, 2)}\n`)
    assert.equal(await ensurePiProviderModelsConfig(provider.id, modelsPath), modelsPath)
    const modelsJson = parseModelsJsonForTest<{ providers?: Record<string, unknown> }>(
      await readFile(modelsPath, 'utf8'),
    )
    assert.equal(Object.keys(modelsJson.providers ?? {})[0], provider.id)
  }
})

test('provider config helpers do not rewrite existing provider entries', async () => {
  const authPath = await tempAuthPath()
  const modelsPath = getPiModelsPath(dirname(authPath))

  await writePiAuthFile({
    xai: { type: 'api_key', key: 'sk-xai' },
    deepseek: { type: 'api_key', key: 'sk-deepseek' },
  }, authPath)
  const authBefore = await readFile(authPath, 'utf8')
  assert.equal(await ensurePiProviderAuthConfig('deepseek', authPath), authPath)
  assert.equal(await readFile(authPath, 'utf8'), authBefore)

  await ensurePiModelsConfigFile(modelsPath)
  await writeFile(modelsPath, `${JSON.stringify({
    providers: {
      xai: {
        apiKey: 'XAI_API_KEY',
        headers: {},
      },
      deepseek: {
        apiKey: 'DEEPSEEK_API_KEY',
        headers: {},
      },
    },
  }, null, 2)}\n`)
  const modelsBefore = await readFile(modelsPath, 'utf8')
  assert.equal(await ensurePiProviderModelsConfig('deepseek', modelsPath), modelsPath)
  assert.equal(await readFile(modelsPath, 'utf8'), modelsBefore)
})

test('Azure OpenAI models.json config includes base URL and deployment affordances', async () => {
  const authPath = await tempAuthPath()
  const modelsPath = getPiModelsPath(dirname(authPath))

  await ensurePiModelsConfigFile(modelsPath)
  assert.equal(await ensurePiProviderModelsConfig(PI_AZURE_OPENAI_PROVIDER_ID, modelsPath), modelsPath)
  let modelsText = await readFile(modelsPath, 'utf8')
  assert.match(modelsText, /\/\/ Azure OpenAI Responses:/)
  assert.match(modelsText, /\/\/ Map Pi\/OpenAI model IDs to Azure deployment names\./)
  let modelsJson = parseModelsJsonForTest<{
    providers?: Record<string, {
      apiKey?: unknown
      baseUrl?: unknown
      deploymentMap?: unknown
      deploymentName?: unknown
      headers?: unknown
      models?: unknown
    }>
  }>(modelsText)
  assert.deepEqual(modelsJson.providers?.[PI_AZURE_OPENAI_PROVIDER_ID], {
    apiKey: 'AZURE_OPENAI_API_KEY',
    headers: {},
    baseUrl: 'https://YOUR_RESOURCE_NAME.openai.azure.com/openai/v1',
    deploymentName: 'YOUR_DEPLOYMENT_NAME',
    deploymentMap: {
      'gpt-5.5': 'YOUR_DEPLOYMENT_NAME',
    },
  })
  assert.deepEqual(await getPiProviderAuthStatus(PI_AZURE_OPENAI_PROVIDER_ID, authPath), {
    connected: true,
    source: 'models-json',
    credentialType: 'api-key',
  })

  await writeFile(modelsPath, `${JSON.stringify({
    providers: {
      [PI_AZURE_OPENAI_PROVIDER_ID]: {
        apiKey: 'AZURE_OPENAI_API_KEY',
        headers: {},
      },
    },
  }, null, 2)}\n`)
  assert.equal(await ensurePiProviderModelsConfig(PI_AZURE_OPENAI_PROVIDER_ID, modelsPath), modelsPath)
  modelsJson = parseModelsJsonForTest<{
    providers?: Record<string, {
      apiKey?: unknown
      baseUrl?: unknown
      deploymentMap?: unknown
      deploymentName?: unknown
      headers?: unknown
      models?: unknown
    }>
  }>(await readFile(modelsPath, 'utf8'))
  assert.equal(
    modelsJson.providers?.[PI_AZURE_OPENAI_PROVIDER_ID]?.baseUrl,
    'https://YOUR_RESOURCE_NAME.openai.azure.com/openai/v1',
  )
  assert.deepEqual(
    modelsJson.providers?.[PI_AZURE_OPENAI_PROVIDER_ID]?.deploymentMap,
    {
      'gpt-5.5': 'YOUR_DEPLOYMENT_NAME',
    },
  )

  await writeFile(modelsPath, `${JSON.stringify({
    providers: {
      [PI_AZURE_OPENAI_PROVIDER_ID]: {
        apiKey: 'AZURE_OPENAI_API_KEY',
        headers: {},
        baseUrl: 'https://my-resource.openai.azure.com/openai/deployments/radius-gpt-55/responses?api-version=2025-04-01-preview',
      },
    },
  }, null, 2)}\n`)
  assert.equal(await ensurePiProviderModelsConfig(PI_AZURE_OPENAI_PROVIDER_ID, modelsPath), modelsPath)
  modelsText = await readFile(modelsPath, 'utf8')
  assert.match(modelsText, /\/\/ If you paste a \/openai\/deployments\/<name>\/responses URL/)
  modelsJson = parseModelsJsonForTest<{
    providers?: Record<string, {
      apiKey?: unknown
      baseUrl?: unknown
      deploymentMap?: unknown
      deploymentName?: unknown
      headers?: unknown
      models?: unknown
    }>
  }>(modelsText)
  assert.deepEqual(modelsJson.providers?.[PI_AZURE_OPENAI_PROVIDER_ID], {
    apiKey: 'AZURE_OPENAI_API_KEY',
    headers: {},
    baseUrl: 'https://my-resource.openai.azure.com/openai/v1',
    deploymentName: 'radius-gpt-55',
    deploymentMap: {
      'gpt-5.5': 'radius-gpt-55',
    },
  })
  assert.equal(getPiAzureOpenAIDeploymentNameMap(modelsPath), 'gpt-5.5=radius-gpt-55')

  const modelsBefore = await readFile(modelsPath, 'utf8')
  assert.equal(await ensurePiProviderModelsConfig(PI_AZURE_OPENAI_PROVIDER_ID, modelsPath), modelsPath)
  assert.equal(await readFile(modelsPath, 'utf8'), modelsBefore)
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

test('Claude Code authorization URL matches installed CLI OAuth parameters', async () => {
  const flow = await __piAnthropicAuthTest.createPiAnthropicAuthorizationFlow(
    'expected-state',
    'http://localhost:53692/callback',
  )
  const url = new URL(flow.url)

  assert.equal(url.origin, 'https://claude.com')
  assert.equal(url.pathname, '/cai/oauth/authorize')
  assert.equal(url.searchParams.get('code'), 'true')
  assert.equal(url.searchParams.get('client_id'), '9d1c250a-e61b-44d9-88ed-5944d1962f5e')
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:53692/callback')
  assert.equal(
    url.searchParams.get('scope'),
    'org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload',
  )
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('state'), 'expected-state')
})

test('Claude Code callback parser accepts authorization-code redirects', () => {
  const result = parsePiAnthropicAuthorizationInput('http://localhost:53692/callback?code=abc123&state=expected', 'expected')
  assert.deepEqual(result, { code: 'abc123', state: 'expected' })
})

test('Claude Code callback server returns a confirmation page on localhost callback', async (t) => {
  if (!await supportsDualLoopback()) {
    t.skip('dual loopback binding is unavailable on this host')
    return
  }

  const probe = await listenOn('127.0.0.1')
  const preferredPort = probe.port
  await closeServer(probe.server)

  const server = await __piAnthropicAuthTest.startPiAnthropicLocalServer('expected-state', {
    preferredPort,
  })
  try {
    assert.equal(server.port, preferredPort)
    assert.equal(server.redirectUri, __piAnthropicAuthTest.createPiAnthropicRedirectUri(preferredPort))
    assert.deepEqual(server.boundHosts.sort(), ['127.0.0.1', '::1'])

    const response = await requestUrl(`http://[::1]:${preferredPort}/callback?code=mock-code&state=expected-state`)
    assert.equal(response.statusCode, 200)
    assert.match(response.body, /You&#39;re all set\./)
    assert.doesNotMatch(response.body, /Signed in to/)
    assert.match(response.body, /<link rel="icon" type="image\/png" href="data:image\/png;base64,/)
    assert.match(response.body, /radius-auth-hero-image/)
    assert.match(response.body, /radius-auth-round-logo/)
    assert.doesNotMatch(response.body, /radius-auth-logomark/)
    assert.match(response.body, /Return to Radius to continue\./)
    assert.doesNotMatch(response.body, /font-family: "Atelia"/)
    assert.match(response.body, /font-family: "DM Sans"/)
    assert.match(response.body, /data:image\/jpeg;base64/)
    assert.match(response.body, /data:image\/png;base64/)
    assert.deepEqual(await server.waitForCallback(), { code: 'mock-code', state: 'expected-state' })
  } finally {
    server.close()
  }
})

test('OpenAI Codex login can be cancelled while waiting for the browser callback', async () => {
  const authPath = await tempAuthPath()
  const controller = new AbortController()
  let promptCalled = false

  await assert.rejects(
    loginToPiOpenAICodex({
      authPath,
      signal: controller.signal,
      openExternal: async () => {
        controller.abort()
      },
      onPrompt: async () => {
        promptCalled = true
        return ''
      },
    }),
    (error) => error instanceof Error && error.name === 'AbortError',
  )

  assert.equal(promptCalled, false)
  assert.equal(await hasPiOpenAICodexAuth(authPath), false)
})

test('Claude Code login can be cancelled while waiting for the browser callback', async () => {
  const authPath = await tempAuthPath()
  const controller = new AbortController()

  await assert.rejects(
    loginToPiAnthropicOAuth({
      authPath,
      signal: controller.signal,
      openExternal: async () => {
        controller.abort()
      },
    }),
    (error) => error instanceof Error && error.name === 'AbortError',
  )

  assert.equal(await hasPiOAuthProviderAuth(PI_ANTHROPIC_PROVIDER_ID, authPath), false)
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
        assert.match(response.body, /You&#39;re all set\./)
        assert.doesNotMatch(response.body, /Signed in to/)
        assert.match(response.body, /<link rel="icon" type="image\/png" href="data:image\/png;base64,/)
        assert.match(response.body, /radius-auth-hero-image/)
        assert.match(response.body, /radius-auth-round-logo/)
        assert.doesNotMatch(response.body, /radius-auth-logomark/)
        assert.match(response.body, /Return to Radius to continue\./)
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

test('Claude Code login keeps localhost callback reachable and stores OAuth credentials', async (t) => {
  if (!await supportsDualLoopback()) {
    t.skip('dual loopback binding is unavailable on this host')
    return
  }

  const authPath = await tempAuthPath()
  const blocker = await listenOn('127.0.0.1')
  const originalFetch = globalThis.fetch
  let redirectUriFromAuthorize: string | null = null
  let redirectUriFromTokenExchange: string | null = null

  globalThis.fetch = (async (url, init) => {
    assert.equal(url, 'https://platform.claude.com/v1/oauth/token')
    const body = init?.body
    assert.equal(typeof body, 'string')
    const parsed = JSON.parse(String(body)) as {
      grant_type?: string
      client_id?: string
      code?: string
      state?: string
      redirect_uri?: string
      code_verifier?: string
    }
    redirectUriFromTokenExchange = parsed.redirect_uri ?? null
    assert.equal(parsed.grant_type, 'authorization_code')
    assert.equal(parsed.client_id, '9d1c250a-e61b-44d9-88ed-5944d1962f5e')
    assert.equal(parsed.code, 'mock-claude-code')
    assert.equal(parsed.state, parsed.code_verifier)
    assert.equal(redirectUriFromTokenExchange, redirectUriFromAuthorize)

    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => JSON.stringify({
        access_token: 'claude-access-token',
        refresh_token: 'claude-refresh-token',
        expires_in: 3_600,
      }),
    } as Response
  }) as typeof fetch

  try {
    await loginToPiAnthropicOAuth({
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
        assert.equal(redirectUriFromAuthorize, __piAnthropicAuthTest.createPiAnthropicRedirectUri(blocker.port))

        const callbackUrl = new URL(redirectUriFromAuthorize)
        callbackUrl.searchParams.set('code', 'mock-claude-code')
        callbackUrl.searchParams.set('state', state)
        const response = await requestUrl(`http://[::1]:${callbackUrl.port}${callbackUrl.pathname}${callbackUrl.search}`)
        assert.equal(response.statusCode, 200)
        assert.match(response.body, /You&#39;re all set\./)
        assert.doesNotMatch(response.body, /Signed in to/)
        assert.match(response.body, /<link rel="icon" type="image\/png" href="data:image\/png;base64,/)
        assert.match(response.body, /radius-auth-hero-image/)
        assert.match(response.body, /radius-auth-round-logo/)
        assert.doesNotMatch(response.body, /radius-auth-logomark/)
        assert.match(response.body, /Return to Radius to continue\./)
      },
      onPrompt: async () => '',
    })

    const auth = await readPiAuthFile(authPath)
    const anthropic = auth[PI_ANTHROPIC_PROVIDER_ID]
    assert.equal(anthropic?.type, 'oauth')
    assert.equal(anthropic?.type === 'oauth' ? anthropic.access : undefined, 'claude-access-token')
    assert.equal(anthropic?.type === 'oauth' ? anthropic.refresh : undefined, 'claude-refresh-token')
    assert.equal(redirectUriFromTokenExchange, redirectUriFromAuthorize)
  } finally {
    globalThis.fetch = originalFetch
    await closeServer(blocker.server)
  }
})

test('the long-lived Claude Code token is the inference-only, one-year token and is saved nowhere', async () => {
  const authPath = await tempAuthPath()
  const originalFetch = globalThis.fetch
  let scopeFromAuthorize: string | null = null
  let tokenRequest: Record<string, unknown> = {}

  globalThis.fetch = (async (url, init) => {
    assert.equal(url, 'https://platform.claude.com/v1/oauth/token')
    tokenRequest = JSON.parse(String(init?.body)) as Record<string, unknown>
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      // No refresh token comes with this grant, and none is required.
      text: async () => JSON.stringify({ access_token: 'sk-ant-oat01-year', expires_in: 31_536_000, scope: 'user:inference' }),
    } as Response
  }) as typeof fetch

  try {
    const before = Date.now()
    const minted = await requestClaudeCodeLongLivedToken({
      authPath,
      timeoutMs: 5_000,
      openExternal: async (authorizeUrl) => {
        const url = new URL(authorizeUrl)
        scopeFromAuthorize = url.searchParams.get('scope')
        const callbackUrl = new URL(url.searchParams.get('redirect_uri') ?? '')
        callbackUrl.searchParams.set('code', 'mock-claude-code')
        callbackUrl.searchParams.set('state', url.searchParams.get('state') ?? '')
        const response = await requestUrl(`http://127.0.0.1:${callbackUrl.port}${callbackUrl.pathname}${callbackUrl.search}`)
        assert.equal(response.statusCode, 200)
      },
    })

    assert.equal(scopeFromAuthorize, 'user:inference')
    assert.equal(tokenRequest.grant_type, 'authorization_code')
    assert.equal(tokenRequest.expires_in, 31_536_000)
    assert.equal(tokenRequest.code, 'mock-claude-code')
    assert.equal(minted.token, 'sk-ant-oat01-year')
    assert.ok(minted.expiresAt >= before + 31_536_000_000 && minted.expiresAt <= Date.now() + 31_536_000_000)
    // The Claude Code login Radius keeps for its own chats is untouched.
    assert.equal((await readPiAuthFile(authPath))[PI_ANTHROPIC_PROVIDER_ID], undefined)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('refreshPiOAuthProviderAuth refreshes stored Claude Code OAuth credentials', async () => {
  const authPath = await tempAuthPath()
  await writePiAuthFile({
    [PI_ANTHROPIC_PROVIDER_ID]: {
      type: 'oauth',
      access: 'old-access',
      refresh: 'old-refresh',
      expires: Date.now() - 1_000,
    },
  }, authPath)

  const originalFetch = globalThis.fetch
  let requestBody: string | null = null
  globalThis.fetch = (async (url, init) => {
    assert.equal(url, 'https://platform.claude.com/v1/oauth/token')
    requestBody = typeof init?.body === 'string' ? init.body : null
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => JSON.stringify({
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        expires_in: 3_600,
      }),
    } as Response
  }) as typeof fetch

  try {
    const refreshed = await refreshPiOAuthProviderAuth(PI_ANTHROPIC_PROVIDER_ID, authPath)
    assert.equal(refreshed, true)

    const parsed = JSON.parse(String(requestBody)) as { grant_type?: string; client_id?: string; refresh_token?: string }
    assert.equal(parsed.grant_type, 'refresh_token')
    assert.equal(parsed.client_id, '9d1c250a-e61b-44d9-88ed-5944d1962f5e')
    assert.equal(parsed.refresh_token, 'old-refresh')

    const auth = await readPiAuthFile(authPath)
    const anthropic = auth[PI_ANTHROPIC_PROVIDER_ID]
    assert.equal(anthropic?.type === 'oauth' ? anthropic.access : undefined, 'new-access')
    assert.equal(anthropic?.type === 'oauth' ? anthropic.refresh : undefined, 'new-refresh')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('refreshPiOAuthProviderAuth returns false without a stored oauth credential', async () => {
  const authPath = await tempAuthPath()
  await writePiAuthFile({
    [PI_ANTHROPIC_PROVIDER_ID]: { type: 'api_key', key: 'sk-ant-key' },
  }, authPath)

  const originalFetch = globalThis.fetch
  let fetched = false
  globalThis.fetch = (async () => {
    fetched = true
    throw new Error('fetch should not be called when no oauth credential is stored')
  }) as typeof fetch

  try {
    assert.equal(await refreshPiOAuthProviderAuth(PI_ANTHROPIC_PROVIDER_ID, authPath), false)
    assert.equal(await refreshPiOAuthProviderAuth(PI_OPENAI_API_PROVIDER_ID, authPath), false)
    assert.equal(fetched, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})
