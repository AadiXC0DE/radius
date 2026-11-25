import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { getShellEnhancedProcessEnv } from '@main/lib/process-env'

export type CodexUserConfigOpenTarget = 'config-file' | 'auth-file' | 'home'
/**
 * Whose Codex home a process uses: the person's own (`user`), or one of
 * Radius's. `radius-other-macs` holds the ChatGPT sign-in that is lent to
 * Codex on the person's other Macs; no chat runs in it.
 */
export type CodexHomeMode = 'radius-chatgpt' | 'radius-api-key' | 'radius-other-macs' | 'user'

export type CodexUserApiKeyProviderConfig = {
  configPath: string
  model?: string
  /** `model_reasoning_effort` from config.toml, when it sets one. */
  reasoningEffort?: string
  providerId: string
  providerLabel: string
  apiKeyEnvVar: string
  endpointHost?: string
  /** The provider's `base_url` from config.toml, when it sets one. */
  baseUrl?: string
}

export type CodexUserApiKeyAuthState = {
  authPath: string
  configPath: string
  providerId: string
  providerLabel: string
  apiKeyEnvVar: string
  authMode: string | null
  hasApiKey: boolean
  hasOpenAiApiKey: boolean
  configured: boolean
}

/** Codex's built-in provider: OpenAI's own models, signed in with a ChatGPT account or an OpenAI key. */
export const CODEX_DEFAULT_MODEL_PROVIDER = 'openai'
// Codex's built-in OpenAI provider authenticates through CODEX_API_KEY.
// OPENAI_API_KEY is still stripped from isolated homes so ambient credentials
// cannot silently override the Radius-managed setup lane.
const CODEX_BUILTIN_API_KEY_ENV_VAR = 'CODEX_API_KEY'
const CODEX_AZURE_API_KEY_ENV_VAR = 'AZURE_OPENAI_API_KEY'
const RADIUS_HOME_ENV_VAR = 'RADIUS_HOME'
const RADIUS_CODEX_HOME_ROOT_ENV_VAR = 'BROWSER_SHELL_RADIUS_CODEX_HOME'
const ISOLATED_CODEX_ENV_KEYS = [
  'AZURE_OPENAI_API_KEY',
  'AZURE_OPENAI_BASE_URL',
  'AZURE_OPENAI_ENDPOINT',
  'CODEX_API_KEY',
  'OPENAI_API_KEY',
  'OPENAI_API_BASE',
  'OPENAI_API_VERSION',
  'OPENAI_BASE_URL',
  'OPENAI_ORG_ID',
  'OPENAI_PROJECT_ID',
] as const

const CODEX_CONFIG_TEMPLATE = [
  '# Codex configuration',
  '# Radius launches the bundled Codex app-server with this CODEX_HOME.',
  '# Add model, model_provider, profiles, MCP servers, and provider config here.',
  '',
].join('\n')

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

function expandHomePath(value: string): string {
  if (value === '~') return homedir()
  if (value.startsWith('~/')) return join(homedir(), value.slice(2))
  return value
}

function radiusCodexHomeRoot(env: NodeJS.ProcessEnv): string {
  const explicitRoot = env[RADIUS_CODEX_HOME_ROOT_ENV_VAR]?.trim()
  if (explicitRoot) return expandHomePath(explicitRoot)
  const radiusHome = env[RADIUS_HOME_ENV_VAR]?.trim()
  return join(radiusHome ? expandHomePath(radiusHome) : join(homedir(), '.radius'), 'agents', 'codex')
}

export function getRadiusCodexHome(
  mode: Exclude<CodexHomeMode, 'user'>,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const folder = mode === 'radius-api-key' ? 'api-key' : mode === 'radius-other-macs' ? 'other-macs' : 'chatgpt'
  return join(radiusCodexHomeRoot(env), folder)
}

export function scopeCodexEnvToHome(
  mode: CodexHomeMode,
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  if (mode === 'user') return { ...env }
  const codexHome = getRadiusCodexHome(mode, env)
  const scoped: NodeJS.ProcessEnv = {
    ...env,
    BROWSER_SHELL_USER_CODEX_HOME: codexHome,
    CODEX_HOME: codexHome,
  }
  for (const key of ISOLATED_CODEX_ENV_KEYS) delete scoped[key]
  return scoped
}

export function getUserCodexHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.BROWSER_SHELL_USER_CODEX_HOME?.trim()
    || env.CODEX_HOME?.trim()
    || join(homedir(), '.codex')
}

export function getUserCodexConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(getUserCodexHome(env), 'config.toml')
}

export function getUserCodexAuthPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(getUserCodexHome(env), 'auth.json')
}

export async function ensureUserCodexHome(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const homePath = getUserCodexHome(env)
  await mkdir(homePath, { recursive: true })
  return homePath
}

export async function ensureUserCodexConfigFile(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const homePath = await ensureUserCodexHome(env)
  const configPath = join(homePath, 'config.toml')
  if (!(await pathExists(configPath))) {
    await writeFile(configPath, CODEX_CONFIG_TEMPLATE, { mode: 0o600 })
  }
  return configPath
}

export async function ensureUserCodexAuthFile(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const homePath = await ensureUserCodexHome(env)
  const authPath = join(homePath, 'auth.json')
  if (!(await pathExists(authPath))) {
    await writeFile(authPath, '{}\n', { mode: 0o600 })
  }
  return authPath
}

function stripTomlComment(line: string): string {
  let quoted = false
  let escaped = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (char === '\\') {
      escaped = true
      continue
    }
    if (char === '"') {
      quoted = !quoted
      continue
    }
    if (char === '#' && !quoted) {
      return line.slice(0, index).trim()
    }
  }
  return line.trim()
}

function parseTomlString(value: string): string | null {
  const trimmed = value.trim()
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string
    } catch {
      return null
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1)
  }
  return null
}

function parseNamedTableId(tableName: string, prefix: string): string | null {
  if (!tableName.startsWith(prefix)) return null
  const tableId = tableName.slice(prefix.length).trim()
  if (!tableId) return null
  const quoted = parseTomlString(tableId)
  if (quoted) return quoted
  return /^[A-Za-z0-9_-]+$/.test(tableId) ? tableId : null
}

function normalizeApiKeyEnvVar(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) return null
  if (trimmed === 'CODEX_ACCESS_TOKEN') return null
  return trimmed
}

function defaultApiKeyEnvVarForProvider(providerId: string, provider: Record<string, string>): string {
  const explicitEnvKey = normalizeApiKeyEnvVar(provider.env_key)
  if (explicitEnvKey) return explicitEnvKey

  const azureSignals = [
    providerId,
    provider.name,
    provider.base_url,
  ].filter(Boolean).join(' ').toLowerCase()
  if (azureSignals.includes('azure')) return CODEX_AZURE_API_KEY_ENV_VAR
  return CODEX_BUILTIN_API_KEY_ENV_VAR
}

function codexProviderLabel(providerId: string, provider: Record<string, string>): string {
  return provider.name?.trim() || providerId || CODEX_DEFAULT_MODEL_PROVIDER
}

function endpointHost(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    return new URL(value).host || undefined
  } catch {
    return undefined
  }
}

export async function readUserCodexApiKeyProviderConfig(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CodexUserApiKeyProviderConfig> {
  const configPath = getUserCodexConfigPath(env)
  let providerId = CODEX_DEFAULT_MODEL_PROVIDER
  let rootModel: string | null = null
  let rootReasoningEffort: string | null = null
  let activeProfileId: string | null = null
  const providers: Record<string, Record<string, string>> = {}
  const profiles: Record<string, Record<string, string>> = {}
  let currentTable: 'root' | 'model-provider' | 'profile' | 'other' = 'root'
  let currentProviderId: string | null = null
  let currentProfileId: string | null = null

  try {
    const toml = await readFile(configPath, 'utf8')
    for (const rawLine of toml.split(/\r?\n/)) {
      const line = stripTomlComment(rawLine)
      if (!line) continue
      if (line.startsWith('[') && line.endsWith(']')) {
        const tableName = line.slice(1, -1).trim()
        currentProviderId = parseNamedTableId(tableName, 'model_providers.')
        currentProfileId = parseNamedTableId(tableName, 'profiles.')
        currentTable = currentProviderId
          ? 'model-provider'
          : currentProfileId
            ? 'profile'
            : 'other'
        if (currentTable === 'model-provider' && currentProviderId && !providers[currentProviderId]) {
          providers[currentProviderId] = {}
        }
        if (currentTable === 'profile' && currentProfileId && !profiles[currentProfileId]) {
          profiles[currentProfileId] = {}
        }
        continue
      }

      const separatorIndex = line.indexOf('=')
      if (separatorIndex < 0) continue
      const key = line.slice(0, separatorIndex).trim()
      const parsedValue = parseTomlString(line.slice(separatorIndex + 1))
      if (!parsedValue) continue

      if (currentTable === 'model-provider' && currentProviderId) {
        providers[currentProviderId][key] = parsedValue
      } else if (currentTable === 'profile' && currentProfileId) {
        profiles[currentProfileId][key] = parsedValue
      } else if (currentTable === 'root' && key === 'model_provider') {
        providerId = parsedValue
      } else if (currentTable === 'root' && key === 'model') {
        rootModel = parsedValue
      } else if (currentTable === 'root' && key === 'model_reasoning_effort') {
        rootReasoningEffort = parsedValue
      } else if (currentTable === 'root' && key === 'profile') {
        activeProfileId = parsedValue
      }
    }
  } catch {
    // Missing or invalid config falls back to Codex's built-in OpenAI provider.
  }

  providerId = activeProfileId
    ? profiles[activeProfileId]?.model_provider?.trim() || providerId
    : providerId
  const model = activeProfileId
    ? profiles[activeProfileId]?.model?.trim() || rootModel?.trim()
    : rootModel?.trim()
  const reasoningEffort = activeProfileId
    ? profiles[activeProfileId]?.model_reasoning_effort?.trim() || rootReasoningEffort?.trim()
    : rootReasoningEffort?.trim()
  const provider = providers[providerId] ?? {}
  return {
    configPath,
    ...(model ? { model } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    providerId,
    providerLabel: codexProviderLabel(providerId, provider),
    apiKeyEnvVar: defaultApiKeyEnvVarForProvider(providerId, provider),
    ...(endpointHost(provider.base_url) ? { endpointHost: endpointHost(provider.base_url) } : {}),
    ...(provider.base_url?.trim() ? { baseUrl: provider.base_url.trim() } : {}),
  }
}

export async function readUserCodexApiKeyAuthState(
  env: NodeJS.ProcessEnv = process.env,
  secretValues: Record<string, string> = {},
): Promise<CodexUserApiKeyAuthState> {
  const provider = await readUserCodexApiKeyProviderConfig(env)
  const authPath = getUserCodexAuthPath(env)
  const hasApiKey = Boolean(secretValues.apiKey?.trim())
  return {
    authPath,
    configPath: provider.configPath,
    providerId: provider.providerId,
    providerLabel: provider.providerLabel,
    apiKeyEnvVar: provider.apiKeyEnvVar,
    authMode: hasApiKey ? 'encrypted' : null,
    hasApiKey,
    hasOpenAiApiKey: provider.apiKeyEnvVar === CODEX_BUILTIN_API_KEY_ENV_VAR && hasApiKey,
    configured: hasApiKey,
  }
}

export function buildCodexAppServerEnv(args: {
  cwd?: string
  env?: NodeJS.ProcessEnv
  homeMode?: CodexHomeMode
} = {}): NodeJS.ProcessEnv {
  const sourceEnv = scopeCodexEnvToHome(args.homeMode ?? 'user', args.env ?? process.env)
  const env: NodeJS.ProcessEnv = {
    ...sourceEnv,
    CODEX_HOME: getUserCodexHome(sourceEnv),
    ...(args.cwd ? { CODEX_WORKING_DIR: args.cwd } : {}),
  }
  delete env.CODEX_ACCESS_TOKEN
  return env
}

/**
 * Build the environment for the Codex app-server. Every `CodexCommandExec` the
 * agent runs resolves its binaries through this PATH, so it has to reflect the
 * user's shell rather than whatever launchd handed the GUI process. Passing an
 * explicit `env` opts out of the login-shell probe, which keeps callers that
 * supply a fixture env deterministic.
 */
export async function resolveCodexAppServerEnv(args: {
  cwd?: string
  env?: NodeJS.ProcessEnv
  homeMode?: CodexHomeMode
  secretValues?: Record<string, string>
} = {}): Promise<NodeJS.ProcessEnv> {
  const sourceEnv = args.env ?? process.env
  const shellEnv = await getShellEnhancedProcessEnv(sourceEnv)
  const env = scopeCodexEnvToHome(args.homeMode ?? 'user', shellEnv)
  if (args.homeMode && args.homeMode !== 'user') {
    await ensureUserCodexConfigFile(env)
  }
  const resolved = buildCodexAppServerEnv({ cwd: args.cwd, env })
  if (args.homeMode && args.homeMode !== 'user') {
    const provider = await readUserCodexApiKeyProviderConfig(resolved)
    delete resolved[provider.apiKeyEnvVar]
    if (args.homeMode === 'radius-api-key' && args.secretValues?.apiKey?.trim()) {
      resolved[provider.apiKeyEnvVar] = args.secretValues.apiKey.trim()
    }
  }
  return resolved
}
