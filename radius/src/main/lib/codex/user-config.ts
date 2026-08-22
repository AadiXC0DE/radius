import { access, chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { getShellEnhancedProcessEnv } from '@main/lib/process-env'

export type CodexUserConfigOpenTarget = 'config-file' | 'auth-file' | 'home'
export type CodexHomeMode = 'radius-chatgpt' | 'radius-api-key' | 'user'

export type CodexUserApiKeyProviderConfig = {
  configPath: string
  providerId: string
  providerLabel: string
  apiKeyEnvVar: string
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

const CODEX_DEFAULT_MODEL_PROVIDER = 'openai'
const CODEX_OPENAI_API_KEY_ENV_VAR = 'OPENAI_API_KEY'
const CODEX_AZURE_API_KEY_ENV_VAR = 'AZURE_OPENAI_API_KEY'
const RADIUS_HOME_ENV_VAR = 'RADIUS_HOME'
const RADIUS_CODEX_HOME_ROOT_ENV_VAR = 'BROWSER_SHELL_RADIUS_CODEX_HOME'
const ISOLATED_CODEX_ENV_KEYS = [
  'AZURE_OPENAI_API_KEY',
  'AZURE_OPENAI_BASE_URL',
  'CODEX_API_KEY',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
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
  return join(radiusCodexHomeRoot(env), mode === 'radius-api-key' ? 'api-key' : 'chatgpt')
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

async function readCodexAuthRecord(authPath: string): Promise<Record<string, unknown>> {
  try {
    const parsed = JSON.parse(await readFile(authPath, 'utf8')) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, unknown>
  } catch {
    return {}
  }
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

function parseModelProviderTableId(tableName: string): string | null {
  if (!tableName.startsWith('model_providers.')) return null
  const providerId = tableName.slice('model_providers.'.length).trim()
  if (!providerId) return null
  const quoted = parseTomlString(providerId)
  if (quoted) return quoted
  return /^[A-Za-z0-9_-]+$/.test(providerId) ? providerId : null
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
  return CODEX_OPENAI_API_KEY_ENV_VAR
}

function codexProviderLabel(providerId: string, provider: Record<string, string>): string {
  return provider.name?.trim() || providerId || CODEX_DEFAULT_MODEL_PROVIDER
}

export async function readUserCodexApiKeyProviderConfig(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CodexUserApiKeyProviderConfig> {
  const configPath = getUserCodexConfigPath(env)
  let providerId = CODEX_DEFAULT_MODEL_PROVIDER
  const providers: Record<string, Record<string, string>> = {}
  let currentTable: 'root' | 'model-provider' | 'other' = 'root'
  let currentProviderId: string | null = null

  try {
    const toml = await readFile(configPath, 'utf8')
    for (const rawLine of toml.split(/\r?\n/)) {
      const line = stripTomlComment(rawLine)
      if (!line) continue
      if (line.startsWith('[') && line.endsWith(']')) {
        currentProviderId = parseModelProviderTableId(line.slice(1, -1).trim())
        currentTable = currentProviderId ? 'model-provider' : 'other'
        if (currentTable === 'model-provider' && currentProviderId && !providers[currentProviderId]) {
          providers[currentProviderId] = {}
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
      } else if (currentTable === 'root' && key === 'model_provider') {
        providerId = parsedValue
      }
    }
  } catch {
    // Missing or invalid config falls back to Codex's built-in OpenAI provider.
  }

  const provider = providers[providerId] ?? {}
  return {
    configPath,
    providerId,
    providerLabel: codexProviderLabel(providerId, provider),
    apiKeyEnvVar: defaultApiKeyEnvVarForProvider(providerId, provider),
  }
}

function codexApiKeyAuthRecord(
  auth: Record<string, unknown>,
  apiKey: string,
  apiKeyEnvVar: string,
): Record<string, unknown> {
  const {
    tokens: _tokens,
    last_refresh: _lastRefresh,
    ...rest
  } = auth
  const next = { ...rest }
  delete next[CODEX_OPENAI_API_KEY_ENV_VAR]
  delete next[CODEX_AZURE_API_KEY_ENV_VAR]
  delete next[apiKeyEnvVar]
  return {
    ...next,
    auth_mode: 'apikey',
    [apiKeyEnvVar]: apiKey,
  }
}

export async function readUserCodexApiKeyAuthState(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CodexUserApiKeyAuthState> {
  const provider = await readUserCodexApiKeyProviderConfig(env)
  const authPath = getUserCodexAuthPath(env)
  const auth = await readCodexAuthRecord(authPath)
  const providerApiKey = auth[provider.apiKeyEnvVar]
  const openAiApiKey = auth.OPENAI_API_KEY
  const authMode = typeof auth.auth_mode === 'string' ? auth.auth_mode : null
  const hasApiKey = typeof providerApiKey === 'string'
    && providerApiKey.trim().length > 0
  const hasOpenAiApiKey = typeof openAiApiKey === 'string'
    && openAiApiKey.trim().length > 0
  return {
    authPath,
    configPath: provider.configPath,
    providerId: provider.providerId,
    providerLabel: provider.providerLabel,
    apiKeyEnvVar: provider.apiKeyEnvVar,
    authMode,
    hasApiKey,
    hasOpenAiApiKey,
    configured: authMode === 'apikey' && hasApiKey,
  }
}

export async function saveUserCodexApiKey(
  apiKey: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const trimmedApiKey = apiKey.trim()
  if (!trimmedApiKey) {
    throw new Error('Paste an API key to continue.')
  }

  const authPath = await ensureUserCodexAuthFile(env)
  const auth = await readCodexAuthRecord(authPath)
  const provider = await readUserCodexApiKeyProviderConfig(env)
  const providerApiKey = auth[provider.apiKeyEnvVar]
  const openAiApiKey = auth[CODEX_OPENAI_API_KEY_ENV_VAR]
  const azureOpenAiApiKey = auth[CODEX_AZURE_API_KEY_ENV_VAR]
  console.info('[codex:user-config] save API key auth file start', {
    authPath,
    codexHome: getUserCodexHome(env),
    providerId: provider.providerId,
    providerLabel: provider.providerLabel,
    apiKeyEnvVar: provider.apiKeyEnvVar,
    previousAuthMode: typeof auth.auth_mode === 'string' ? auth.auth_mode : null,
    hadTokens: Boolean(auth.tokens),
    hadProviderApiKey: typeof providerApiKey === 'string'
      && providerApiKey.length > 0,
    hadOpenAiApiKey: typeof openAiApiKey === 'string'
      && openAiApiKey.length > 0,
    hadAzureOpenAiApiKey: typeof azureOpenAiApiKey === 'string'
      && azureOpenAiApiKey.length > 0,
    apiKeyLength: trimmedApiKey.length,
  })
  await writeFile(authPath, `${JSON.stringify(codexApiKeyAuthRecord(auth, trimmedApiKey, provider.apiKeyEnvVar), null, 2)}\n`, {
    mode: 0o600,
  })
  try {
    await chmod(authPath, 0o600)
  } catch {
    // Permissions are best-effort on non-POSIX filesystems.
  }
  console.info('[codex:user-config] save API key auth file complete', {
    authPath,
    authMode: 'apikey',
    providerId: provider.providerId,
    apiKeyEnvVar: provider.apiKeyEnvVar,
  })
  return authPath
}

async function applySavedCodexApiKeyEnv(env: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv> {
  const state = await readUserCodexApiKeyAuthState(env)
  if (!state.configured) return env
  const auth = await readCodexAuthRecord(state.authPath)
  const apiKey = auth[state.apiKeyEnvVar]
  if (typeof apiKey !== 'string' || apiKey.trim().length === 0) return env
  return {
    ...env,
    [state.apiKeyEnvVar]: apiKey.trim(),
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
} = {}): Promise<NodeJS.ProcessEnv> {
  const sourceEnv = args.env ?? process.env
  const shellEnv = await getShellEnhancedProcessEnv(sourceEnv)
  const env = scopeCodexEnvToHome(args.homeMode ?? 'user', shellEnv)
  if (args.homeMode && args.homeMode !== 'user') {
    await ensureUserCodexConfigFile(env)
  }
  return applySavedCodexApiKeyEnv(buildCodexAppServerEnv({ cwd: args.cwd, env }))
}
