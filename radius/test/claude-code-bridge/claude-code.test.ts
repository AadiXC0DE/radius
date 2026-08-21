import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID,
  CLAUDE_CODE_PROVIDER_ID,
  clampClaudeCodeIntelligenceLevelForRuntimeModel,
  clampClaudeCodeSpeedForRuntimeModel,
  claudeCodeEffortFromIntelligenceLevel,
  claudeCodeFallbackModelFromRuntimeModel,
  claudeCodeRuntimeModelId,
  claudeCodeSdkModelFromRuntimeModel,
  isClaudeCodeRuntimeModel,
  speedOptionsForClaudeCodeRuntimeModel,
  supportedIntelligenceLevelsForClaudeCodeRuntimeModel,
} from '../../src/shared/claude-code/claude-code-runtime.ts'
import { createClaudeCodeModelCatalog } from '../../src/shared/claude-code/claude-code-model-catalog.ts'
import {
  createClaudeCodeRuntimeConfiguration,
  createClaudeCodeRuntimeExtension,
} from '../../src/main/extensions/agent-harnesses/claude-code/index.ts'
import type { BrowserShellChatStartRequest } from '../../src/shared/chat/contracts.ts'
import {
  buildClaudeCodeEnv,
  getUserClaudeCodeConfigStatus,
  saveUserClaudeCodeApiKey,
  scopeClaudeCodeEnvToHome,
} from '../../src/main/lib/claude-code/user-config.ts'
import { zodRawShapeFromJsonSchema } from '../../src/main/lib/claude-code/dynamic-tools.ts'
import { parseAgentHarnessSettingsConfig } from '../../src/shared/agent-runtime/harness-settings-catalog.ts'
import { agentHarnessSettingsConfigToml } from '../../src/main/extensions/agent-harnesses/claude-code/config.generated.ts'

const CLAUDE_HARNESS_INDEX_PATH = join(
  process.cwd(),
  'src/main/extensions/agent-harnesses/claude-code/index.ts',
)

test('runtime model id normalizes to the claude-code namespace', () => {
  assert.equal(claudeCodeRuntimeModelId('opus-5'), 'claude-code/opus-5')
  assert.equal(claudeCodeRuntimeModelId('opus-4-8'), 'claude-code/opus-4-8')
  assert.equal(claudeCodeRuntimeModelId('claude-code/sonnet-5'), 'claude-code/sonnet-5')
  assert.equal(claudeCodeRuntimeModelId(null), CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID)
  assert.equal(isClaudeCodeRuntimeModel('claude-code/haiku-4-5'), true)
  assert.equal(isClaudeCodeRuntimeModel('codex-bridge/gpt-5.5'), false)
})

test('runtime model maps to native SDK model id', () => {
  assert.equal(claudeCodeSdkModelFromRuntimeModel('claude-code/opus-5'), 'claude-opus-5')
  assert.equal(claudeCodeSdkModelFromRuntimeModel('claude-code/opus-4-8'), 'claude-opus-4-8')
  assert.equal(claudeCodeSdkModelFromRuntimeModel('claude-code/fable-5'), 'claude-fable-5')
  assert.equal(claudeCodeSdkModelFromRuntimeModel('claude-code/sonnet-5'), 'claude-sonnet-5')
  assert.equal(claudeCodeSdkModelFromRuntimeModel('claude-code/haiku-4-5'), 'claude-haiku-4-5')
  // Default follows Claude Code's current Opus model.
  assert.equal(claudeCodeSdkModelFromRuntimeModel(null), 'claude-opus-5')
})

test('fast mode is offered for Opus 5 and Opus 4.8 only and speed clamps elsewhere', () => {
  assert.equal(clampClaudeCodeSpeedForRuntimeModel('claude-code/opus-5', 'fast'), 'fast')
  assert.equal(clampClaudeCodeSpeedForRuntimeModel('claude-code/opus-4-8', 'fast'), 'fast')
  assert.equal(clampClaudeCodeSpeedForRuntimeModel('claude-code/fable-5', 'fast'), 'standard')
  assert.equal(clampClaudeCodeSpeedForRuntimeModel('claude-code/sonnet-5', 'fast'), 'standard')
  assert.equal(clampClaudeCodeSpeedForRuntimeModel('claude-code/haiku-4-5', 'fast'), 'standard')
  const speedIds = (model: string) => speedOptionsForClaudeCodeRuntimeModel(model).map((option) => option.id)
  assert.ok(speedIds('claude-code/opus-5').includes('fast'))
  assert.ok(speedIds('claude-code/opus-4-8').includes('fast'))
  assert.deepEqual(speedIds('claude-code/fable-5'), ['standard'])
  assert.deepEqual(speedIds('claude-code/sonnet-5'), ['standard'])
})

test('fable-5 drops the off thinking level and clamps stored off to high', () => {
  assert.deepEqual(
    [...supportedIntelligenceLevelsForClaudeCodeRuntimeModel('claude-code/fable-5')],
    ['low', 'medium', 'high', 'xhigh'],
  )
  assert.ok(supportedIntelligenceLevelsForClaudeCodeRuntimeModel('claude-code/opus-4-8').includes('off'))
  assert.equal(clampClaudeCodeIntelligenceLevelForRuntimeModel('claude-code/fable-5', 'off'), 'high')
  assert.equal(clampClaudeCodeIntelligenceLevelForRuntimeModel('claude-code/opus-4-8', 'off'), 'off')
})

test('opus-5 alone exposes max effort and preserves the existing Claude ladders', () => {
  assert.deepEqual(
    [...supportedIntelligenceLevelsForClaudeCodeRuntimeModel('claude-code/opus-5')],
    ['off', 'low', 'medium', 'high', 'xhigh', 'max'],
  )
  assert.equal(
    supportedIntelligenceLevelsForClaudeCodeRuntimeModel('claude-code/opus-4-8').includes('max'),
    false,
  )
  assert.equal(
    supportedIntelligenceLevelsForClaudeCodeRuntimeModel('claude-code/sonnet-5').includes('max'),
    false,
  )
  assert.equal(clampClaudeCodeIntelligenceLevelForRuntimeModel('claude-code/opus-5', 'max'), 'max')
  assert.equal(clampClaudeCodeIntelligenceLevelForRuntimeModel('claude-code/opus-4-8', 'max'), 'high')
})

function startRequestForRuntime(runtime: {
  model?: string
  intelligenceLevel?: string
  speed?: string
  permissionMode?: string
}): BrowserShellChatStartRequest {
  return {
    context: {
      identity: {},
      runtime,
    },
  } as unknown as BrowserShellChatStartRequest
}

test('runtime configuration maps model constraints to SDK options', () => {
  // Fable 5 + stored 'off' clamps to effort high and never disables thinking (API 400).
  const fable = createClaudeCodeRuntimeConfiguration({
    request: startRequestForRuntime({ model: 'claude-code/fable-5', intelligenceLevel: 'off', speed: 'fast' }),
    cwd: '/tmp',
  }).options
  assert.equal(fable.effort, 'high')
  assert.equal('thinking' in fable, false)
  assert.equal(fable.fallbackModel, 'claude-opus-5')
  assert.deepEqual(fable.settings, { fastMode: false })

  // Opus 4.8 honors fast mode and keeps thinking-off behavior.
  const opusFast = createClaudeCodeRuntimeConfiguration({
    request: startRequestForRuntime({ model: 'claude-code/opus-4-8', intelligenceLevel: 'high', speed: 'fast' }),
    cwd: '/tmp',
  }).options
  assert.deepEqual(opusFast.settings, { fastMode: true })
  assert.equal(opusFast.fallbackModel, undefined)

  const opusOff = createClaudeCodeRuntimeConfiguration({
    request: startRequestForRuntime({ model: 'claude-code/opus-4-8', intelligenceLevel: 'off', speed: 'standard' }),
    cwd: '/tmp',
  }).options
  assert.deepEqual(opusOff.thinking, { type: 'disabled' })
  assert.equal(opusOff.effort, undefined)
  assert.deepEqual(opusOff.settings, { fastMode: false })

  const opus5Max = createClaudeCodeRuntimeConfiguration({
    request: startRequestForRuntime({ model: 'claude-code/opus-5', intelligenceLevel: 'max', speed: 'fast' }),
    cwd: '/tmp',
  }).options
  assert.equal(opus5Max.effort, 'max')
  assert.equal('thinking' in opus5Max, false)
  assert.deepEqual(opus5Max.settings, { fastMode: true })
})

test('runtime configuration grants extra workspace roots as additional directories', () => {
  const options = createClaudeCodeRuntimeConfiguration({
    request: startRequestForRuntime({ model: 'claude-code/opus-4-8', intelligenceLevel: 'high', speed: 'standard' }),
    cwd: '/tmp/project',
    extraWorkspaceRoots: ['/tmp/project', '/tmp/radius-chat-attachment-root'],
  }).options
  assert.deepEqual(options.additionalDirectories, ['/tmp/project', '/tmp/radius-chat-attachment-root'])
})

test('runtime configuration explicitly enables the SDK bypass capability only when requested', () => {
  const bypass = createClaudeCodeRuntimeConfiguration({
    request: startRequestForRuntime({
      model: 'claude-code/opus-5',
      intelligenceLevel: 'high',
      speed: 'standard',
      permissionMode: 'bypass',
    }),
    cwd: '/tmp/project',
  }).options
  const ask = createClaudeCodeRuntimeConfiguration({
    request: startRequestForRuntime({
      model: 'claude-code/opus-5',
      intelligenceLevel: 'high',
      speed: 'standard',
      permissionMode: 'ask',
    }),
    cwd: '/tmp/project',
  }).options

  assert.equal(bypass.allowDangerouslySkipPermissions, true)
  assert.equal(ask.allowDangerouslySkipPermissions, undefined)
})

test('fallback model is wired for fable-5 only', () => {
  assert.equal(claudeCodeFallbackModelFromRuntimeModel('claude-code/fable-5'), 'claude-opus-5')
  assert.equal(claudeCodeFallbackModelFromRuntimeModel('claude-code/opus-5'), undefined)
  assert.equal(claudeCodeFallbackModelFromRuntimeModel('claude-code/opus-4-8'), undefined)
  assert.equal(claudeCodeFallbackModelFromRuntimeModel('claude-code/sonnet-5'), undefined)
})

test('intelligence level maps to SDK effort, off disables thinking', () => {
  assert.equal(claudeCodeEffortFromIntelligenceLevel('off'), null)
  assert.equal(claudeCodeEffortFromIntelligenceLevel('low'), 'low')
  assert.equal(claudeCodeEffortFromIntelligenceLevel('high'), 'high')
  assert.equal(claudeCodeEffortFromIntelligenceLevel('xhigh'), 'xhigh')
  assert.equal(claudeCodeEffortFromIntelligenceLevel('max'), 'max')
})

test('model catalog exposes current and legacy Claude models under the claude-code provider', () => {
  const catalog = createClaudeCodeModelCatalog()
  assert.equal(catalog.provider, CLAUDE_CODE_PROVIDER_ID)
  assert.equal(catalog.defaultModel, CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID)
  const labels = catalog.models.map((model) => model.label)
  assert.deepEqual(labels, ['Opus 5', 'Opus 4.8', 'Fable 5', 'Sonnet 5', 'Haiku 4.5'])
  assert.equal(catalog.models.every((model) => model.thinking === true), true)
  const byLabel = new Map(catalog.models.map((model) => [model.label, model]))
  assert.equal(byLabel.get('Opus 5')?.rank, 'Default')
  assert.equal(byLabel.get('Opus 5')?.supportsPrioritySpeed, true)
  assert.deepEqual(byLabel.get('Opus 5')?.supportedThinkingLevels, ['off', 'low', 'medium', 'high', 'xhigh', 'max'])
  assert.equal(byLabel.get('Opus 4.8')?.rank, undefined)
  assert.equal(byLabel.get('Opus 4.8')?.supportsPrioritySpeed, true)
  assert.equal(byLabel.get('Fable 5')?.supportsPrioritySpeed, false)
  assert.deepEqual(byLabel.get('Fable 5')?.supportedThinkingLevels, ['low', 'medium', 'high', 'xhigh'])
  assert.ok(byLabel.get('Opus 4.8')?.supportedThinkingLevels?.includes('off'))
})

test('Opus 5 model identifiers declare the one-million-token context window', async () => {
  const source = await readFile(join(process.cwd(), '../packages/chat-core/src/context/config.ts'), 'utf8')
  assert.match(source, /'claude-opus-5': 1_000_000/)
  assert.match(source, /'anthropic\/claude-opus-5': 1_000_000/)
  assert.match(source, /'claude-code\/opus-5': 1_000_000/)
})

test('API key setup writes a Radius-owned credentials file and reports connected', async () => {
  const radiusRoot = await mkdtemp(join(tmpdir(), 'radius-claude-user-config-'))
  const env = scopeClaudeCodeEnvToHome('radius-api-key', {
    BROWSER_SHELL_RADIUS_CLAUDE_HOME: radiusRoot,
  })
  const claudeHome = join(radiusRoot, 'api-key')
  const savedPath = await saveUserClaudeCodeApiKey('  sk-ant-test-key  ', env)
  const auth = JSON.parse(await readFile(join(claudeHome, '.radius-credentials.json'), 'utf8')) as Record<string, unknown>
  const status = await getUserClaudeCodeConfigStatus(env)

  assert.equal(savedPath, join(claudeHome, '.radius-credentials.json'))
  assert.equal(auth.ANTHROPIC_API_KEY, 'sk-ant-test-key')
  assert.equal(status.connected, true)
  assert.equal(status.credentialSource, 'auth-file')
  assert.equal(status.credentialType, 'api-key')
})

test('Claude Code env only injects Radius-saved API keys for the API key lane', async () => {
  const radiusRoot = await mkdtemp(join(tmpdir(), 'radius-claude-env-'))
  const env = { BROWSER_SHELL_RADIUS_CLAUDE_HOME: radiusRoot } as NodeJS.ProcessEnv
  await saveUserClaudeCodeApiKey(
    '  sk-ant-lane-key  ',
    scopeClaudeCodeEnvToHome('radius-api-key', env),
  )

  const apiKeyLaneEnv = await buildClaudeCodeEnv({ env, activeSetupLaneId: 'claude-api-key' })
  const oauthLaneEnv = await buildClaudeCodeEnv({
    env: {
      ...env,
      ANTHROPIC_API_KEY: 'sk-ant-env-key',
      ANTHROPIC_BASE_URL: 'https://ambient-proxy.example.test',
    },
    activeSetupLaneId: 'claude-oauth',
  })
  const compatibilityEnv = await buildClaudeCodeEnv({
    env,
    activeSetupLaneId: 'claude-oauth',
    disableExperimentalBetas: true,
  })

  assert.equal(apiKeyLaneEnv.ANTHROPIC_API_KEY, 'sk-ant-lane-key')
  assert.equal(apiKeyLaneEnv.CLAUDE_CONFIG_DIR, join(radiusRoot, 'api-key'))
  assert.equal(oauthLaneEnv.ANTHROPIC_API_KEY, undefined)
  assert.equal(oauthLaneEnv.ANTHROPIC_BASE_URL, undefined)
  assert.equal(oauthLaneEnv.CLAUDE_CONFIG_DIR, join(radiusRoot, 'oauth'))
  assert.equal(oauthLaneEnv.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS, undefined)
  assert.equal(compatibilityEnv.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS, '1')
})

test('native OAuth credentials are classified as a Claude account connection', async () => {
  const radiusRoot = await mkdtemp(join(tmpdir(), 'radius-claude-oauth-'))
  const env = scopeClaudeCodeEnvToHome('radius-oauth', {
    BROWSER_SHELL_RADIUS_CLAUDE_HOME: radiusRoot,
    RADIUS_CLAUDE_SKIP_CLI_AUTH: '1',
  })
  const claudeHome = join(radiusRoot, 'oauth')
  await mkdir(claudeHome, { recursive: true })
  await writeFile(
    join(claudeHome, '.credentials.json'),
    JSON.stringify({ claudeAiOauth: { accessToken: 'oauth-token', refreshToken: 'r' } }),
  )
  const status = await getUserClaudeCodeConfigStatus(env)
  assert.equal(status.connected, true)
  assert.equal(status.credentialType, 'oauth')
})

test('missing auth reports disconnected', async () => {
  const radiusRoot = await mkdtemp(join(tmpdir(), 'radius-claude-empty-'))
  const env = scopeClaudeCodeEnvToHome('radius-oauth', {
    BROWSER_SHELL_RADIUS_CLAUDE_HOME: radiusRoot,
    RADIUS_CLAUDE_SKIP_CLI_AUTH: '1',
  })
  const status = await getUserClaudeCodeConfigStatus(env)
  assert.equal(status.connected, false)
  assert.equal(status.credentialType, 'none')
})

test('JSON Schema converts to a Zod raw shape with required/optional fields', () => {
  const shape = zodRawShapeFromJsonSchema({
    type: 'object',
    required: ['query'],
    properties: {
      query: { type: 'string', description: 'Search query' },
      maxResults: { type: 'number' },
      format: { type: 'string', enum: ['png', 'jpeg'] },
      flag: { type: 'boolean' },
    },
  }) as unknown as Record<string, { safeParse: (value: unknown) => { success: boolean } }>
  assert.deepEqual(Object.keys(shape).sort(), ['flag', 'format', 'maxResults', 'query'])
  // Required field parses a value; optional field accepts undefined.
  assert.equal(shape.query.safeParse('hello').success, true)
  assert.equal(shape.maxResults.safeParse(undefined).success, true)
  assert.equal(shape.format.safeParse('gif').success, false)
  assert.equal(shape.format.safeParse('png').success, true)
})

test('bundled config.toml exposes only Claude Code and API-key setup lanes', () => {
  const config = parseAgentHarnessSettingsConfig(agentHarnessSettingsConfigToml, 'claude-code/config.toml')
  assert.equal(config.id, 'claude-code')
  assert.equal(config.runtimeProvider, 'claude-code')
  assert.equal(config.logo, 'claude')
  assert.equal(config.defaultSetupLane, 'claude-oauth')
  const oauthLane = config.setupLanes.find((lane) => lane.id === 'claude-oauth')
  assert.equal(oauthLane?.label, 'Claude Code')
  assert.equal(oauthLane?.primaryActionId, 'claude.login')
  const apiKeyLane = config.setupLanes.find((lane) => lane.id === 'claude-api-key')
  assert.equal(apiKeyLane?.credentialType, 'api-key')
  assert.deepEqual(apiKeyLane?.fields?.map((field) => field.id), ['apiKey'])
  assert.equal(apiKeyLane?.fields?.[0]?.placeholder, 'Anthropic API key')
  assert.deepEqual(config.setupLanes.map((lane) => lane.id), ['claude-oauth', 'claude-api-key'])
  assert.equal(config.advancedSetup?.actionId, 'claude.openActiveSettings')
  assert.deepEqual(config.models, ['Opus 4.8', 'Fable 5', 'Sonnet 5', 'Haiku 4.5'])
})

test('extension owns settings status, API key submit, and native actions', async () => {
  const savedApiKeys: string[] = []
  const executedActions: string[] = []
  const loginSignals: Array<AbortSignal | undefined> = []
  const extension = createClaudeCodeRuntimeExtension({
    startTurn: async () => {},
    abortTurn: () => {},
    steerTurn: () => {},
    getAuthStatus: async () => ({
      connected: true,
      credentialSource: 'auth-file',
      credentialType: 'oauth',
      description: 'Claude Code will use your Claude subscription login.',
      providerLabel: 'Claude',
      authLabel: 'Claude account',
      homePath: '/tmp/.claude',
      settingsPath: '/tmp/.claude/settings.json',
      authPath: '/tmp/.claude/.credentials.json',
    }),
    saveApiKey: async (apiKey, setupLaneId) => {
      savedApiKeys.push(`${setupLaneId}:${apiKey}`)
    },
    runLogin: async (setupLaneId, signal) => {
      executedActions.push(`login:${setupLaneId}`)
      loginSignals.push(signal)
    },
    openConfig: async (target, setupLaneId) => {
      executedActions.push(`open:${target}:${setupLaneId}`)
    },
  })
  const settings = extension.settings
  assert.ok(settings)
  assert.ok(settings.submit)
  assert.ok(settings.execute)

  assert.deepEqual(await settings.status?.({ setupLaneId: 'claude-api-key' }), {
    connected: false,
    credentialSource: 'none',
    credentialType: 'api-key',
    description: 'Save an Anthropic API key for Claude Code',
    providerLabel: 'Claude',
    authLabel: 'Claude account',
  })

  await settings.submit!({
    setupLaneId: 'claude-api-key',
    values: { apiKey: '  sk-ant-settings  ' },
  })
  assert.deepEqual(savedApiKeys, ['claude-api-key:sk-ant-settings'])

  const loginController = new AbortController()
  await settings.execute!({
    actionId: 'claude.login',
    setupLaneId: 'claude-oauth',
    signal: loginController.signal,
  })
  await settings.execute!({ actionId: 'claude.openActiveSettings', setupLaneId: 'claude-oauth' })
  await settings.execute!({ actionId: 'claude.openIsolatedSettings', setupLaneId: 'claude-api-key' })
  assert.deepEqual(executedActions, [
    'login:claude-oauth',
    'open:settings-file:claude-oauth',
    'open:settings-file:claude-api-key',
  ])
  assert.deepEqual(loginSignals, [loginController.signal])
})

test('Claude login runs hidden without opening a Terminal command file', async () => {
  const source = await readFile(CLAUDE_HARNESS_INDEX_PATH, 'utf8')

  assert.match(source, /runHiddenCliLogin/)
  assert.match(source, /command: claudePath/)
  assert.match(source, /args: \['auth', 'login'\]/)
  assert.match(source, /scopeClaudeCodeEnvToHome\(homeMode\)/)
  assert.match(
    source,
    /clearClaudeCliAuthStatusCache\(\)[\s\S]*try \{[\s\S]*await runHiddenCliLogin\([\s\S]*\} finally \{[\s\S]*clearClaudeCliAuthStatusCache\(\)/,
  )
  assert.match(source, /signal,/)
  assert.doesNotMatch(source, /Run Claude Login\.command/)
  assert.doesNotMatch(source, /openPathInDefaultApp\(scriptPath\)/)
  assert.doesNotMatch(source, /writeFile\(scriptPath/)
})

test('Claude Code lane is not configured by API key auth status', async () => {
  const extension = createClaudeCodeRuntimeExtension({
    startTurn: async () => {},
    abortTurn: () => {},
    steerTurn: () => {},
    getAuthStatus: async () => ({
      connected: true,
      credentialSource: 'auth-file',
      credentialType: 'api-key',
      description: 'Claude Code will use the saved Anthropic API key.',
      providerLabel: 'Anthropic',
      authLabel: 'API key',
      homePath: '/tmp/.claude',
      settingsPath: '/tmp/.claude/settings.json',
      authPath: '/tmp/.claude/.credentials.json',
    }),
    saveApiKey: async () => {},
    runLogin: async () => {},
    openConfig: async () => {},
  })

  assert.deepEqual(await extension.settings?.status?.({ setupLaneId: 'claude-oauth' }), {
    connected: false,
    credentialSource: 'none',
    credentialType: 'oauth',
    description: 'Run claude login to use your Claude subscription login.',
    providerLabel: 'Claude',
    authLabel: 'Needs login',
  })
  assert.deepEqual(await extension.settings?.status?.({ setupLaneId: 'claude-api-key' }), {
    connected: true,
    credentialSource: 'auth-file',
    credentialType: 'api-key',
    description: 'Claude Code will use the saved Anthropic API key.',
    providerLabel: 'Anthropic',
    authLabel: 'API key',
  })
})

test('Claude OAuth and API-key lanes stay connected independently and switch by lane', async () => {
  const requestedLanes: Array<string | undefined> = []
  const extension = createClaudeCodeRuntimeExtension({
    startTurn: async () => {},
    abortTurn: () => {},
    steerTurn: () => {},
    getAuthStatus: async (setupLaneId) => {
      requestedLanes.push(setupLaneId)
      const apiKey = setupLaneId === 'claude-api-key'
      return {
        connected: true,
        credentialSource: 'auth-file',
        credentialType: apiKey ? 'api-key' : 'oauth',
        description: apiKey ? 'API key profile' : 'OAuth profile',
        providerLabel: apiKey ? 'Anthropic' : 'Claude',
        authLabel: apiKey ? 'API key' : 'Claude account',
        homePath: apiKey ? '/tmp/radius/claude/api-key' : '/tmp/radius/claude/oauth',
        settingsPath: apiKey ? '/tmp/radius/claude/api-key/settings.json' : '/tmp/radius/claude/oauth/settings.json',
        authPath: apiKey ? '/tmp/radius/claude/api-key/.credentials.json' : '/tmp/radius/claude/oauth/.credentials.json',
      }
    },
    saveApiKey: async () => {},
    runLogin: async () => {},
    openConfig: async () => {},
  })

  assert.equal((await extension.settings?.status?.({ setupLaneId: 'claude-oauth' }))?.credentialType, 'oauth')
  assert.equal((await extension.settings?.status?.({ setupLaneId: 'claude-api-key' }))?.credentialType, 'api-key')
  assert.deepEqual(requestedLanes, ['claude-oauth', 'claude-api-key'])
})

test('claude code steer throws when no live session can accept the message', async () => {
  // turn.steer contract: a steer that cannot reach a live SDK session must
  // throw (not silently return) so the chat turn service re-delivers the
  // message as the next turn instead of dropping it.
  const { steerClaudeCodeRun } = await import('../../src/main/lib/claude-code/session-manager.ts')
  assert.throws(
    () => steerClaudeCodeRun('claude-steer-request-without-active-session', 'follow up'),
    /No active Claude Code session to steer/,
  )
})
