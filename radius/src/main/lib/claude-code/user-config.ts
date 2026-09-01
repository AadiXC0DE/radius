import { access, mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import type {
  BrowserShellAgentCredentialSource,
  BrowserShellAgentCredentialType,
} from '@shared/agent-auth/contracts'

import { getShellEnhancedProcessEnv } from '@main/lib/process-env'

import { resolveAvailableClaudeCodePath } from './binary.ts'

const execFileAsync = promisify(execFile)

export type ClaudeCodeUserConfigOpenTarget = 'settings-file' | 'auth-file' | 'home'
export type ClaudeCodeHomeMode = 'radius-oauth' | 'radius-api-key' | 'user'

export interface ClaudeCodeUserConfigStatus {
  connected: boolean
  credentialSource: BrowserShellAgentCredentialSource
  credentialType: BrowserShellAgentCredentialType
  description: string
  providerLabel: string
  authLabel: string
  homePath: string
  settingsPath: string
  authPath: string
}

type ClaudeCodeApiKeyValidationClient = {
  models: {
    list(
      params?: { limit?: number },
      options?: { timeout?: number; maxRetries?: number },
    ): PromiseLike<unknown>
  }
}

export type ClaudeCodeApiKeyValidationDependencies = {
  createClient?: (apiKey: string) => ClaudeCodeApiKeyValidationClient
}

const CLAUDE_SETTINGS_TEMPLATE = `${JSON.stringify(
  {
    $schema: 'https://json.schemastore.org/claude-code-settings.json',
  },
  null,
  2,
)}\n`

/** Radius-owned side file that stores the API key for the "API key" setup lane. */
const RADIUS_CLAUDE_CREDENTIALS_FILE = '.radius-credentials.json'
/** Native Claude Code OAuth credential file written by `claude login`. */
const CLAUDE_NATIVE_CREDENTIALS_FILE = '.credentials.json'
const RADIUS_CLAUDE_HOME_ROOT_ENV_VAR = 'BROWSER_SHELL_RADIUS_CLAUDE_HOME'
const CLAUDE_CLI_AUTH_STATUS_CACHE_MS = 10_000
const ISOLATED_CLAUDE_ENV_VARS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_CUSTOM_HEADERS',
  'ANTHROPIC_VERTEX_PROJECT_ID',
  'AWS_ACCESS_KEY_ID',
  'AWS_BEARER_TOKEN_BEDROCK',
  'AWS_DEFAULT_REGION',
  'AWS_PROFILE',
  'AWS_REGION',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'CLOUD_ML_REGION',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_VERTEX',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_CLOUD_PROJECT',
] as const

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

function radiusClaudeCodeHomeRoot(env: NodeJS.ProcessEnv): string {
  return env[RADIUS_CLAUDE_HOME_ROOT_ENV_VAR]?.trim()
    || join(homedir(), '.radius', 'agents', 'claude-code')
}

export function getUserClaudeCodeHome(
  env: NodeJS.ProcessEnv = process.env,
  mode: ClaudeCodeHomeMode = 'user',
): string {
  if (mode !== 'user') {
    return join(radiusClaudeCodeHomeRoot(env), mode === 'radius-api-key' ? 'api-key' : 'oauth')
  }
  return env.BROWSER_SHELL_USER_CLAUDE_HOME?.trim()
    || env.CLAUDE_CONFIG_DIR?.trim()
    || join(homedir(), '.claude')
}

export function scopeClaudeCodeEnvToHome(
  mode: ClaudeCodeHomeMode,
  sourceEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env = { ...sourceEnv }
  const home = getUserClaudeCodeHome(sourceEnv, mode)
  env.BROWSER_SHELL_USER_CLAUDE_HOME = home
  env.CLAUDE_CONFIG_DIR = home
  if (mode !== 'user') {
    for (const name of ISOLATED_CLAUDE_ENV_VARS) delete env[name]
  }
  return env
}

export function getUserClaudeCodeSettingsPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(getUserClaudeCodeHome(env), 'settings.json')
}

export function getUserClaudeCodeAuthPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(getUserClaudeCodeHome(env), CLAUDE_NATIVE_CREDENTIALS_FILE)
}

export function getUserClaudeCodeRadiusAuthPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(getUserClaudeCodeHome(env), RADIUS_CLAUDE_CREDENTIALS_FILE)
}

export async function ensureUserClaudeCodeHome(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const homePath = getUserClaudeCodeHome(env)
  await mkdir(homePath, { recursive: true })
  return homePath
}

export async function ensureUserClaudeCodeSettingsFile(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const homePath = await ensureUserClaudeCodeHome(env)
  const settingsPath = join(homePath, 'settings.json')
  if (!(await pathExists(settingsPath))) {
    await writeFile(settingsPath, CLAUDE_SETTINGS_TEMPLATE, { mode: 0o600 })
  }
  return settingsPath
}

async function readJsonRecord(path: string): Promise<Record<string, unknown>> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, unknown>
  } catch {
    return {}
  }
}

async function readRadiusApiKey(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const record = await readJsonRecord(getUserClaudeCodeRadiusAuthPath(env))
  const value = record.ANTHROPIC_API_KEY
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** Whether the Radius-owned API-key side file holds a key (cheap file read). */
export async function hasUserClaudeCodeSavedApiKey(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  return (await readRadiusApiKey(env)) !== null
}

export async function clearUserClaudeCodeLegacyApiKey(
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  try {
    await unlink(getUserClaudeCodeRadiusAuthPath(env))
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error
  }
}

export async function validateUserClaudeCodeApiKey(
  apiKey: string,
  dependencies: ClaudeCodeApiKeyValidationDependencies = {},
): Promise<void> {
  const trimmedApiKey = apiKey.trim()
  if (!trimmedApiKey) {
    throw new Error('Paste an Anthropic API key to continue.')
  }

  const client = dependencies.createClient?.(trimmedApiKey)
    ?? new (await import('@anthropic-ai/sdk')).default({ apiKey: trimmedApiKey })
  try {
    await client.models.list({ limit: 1 }, { timeout: 10_000, maxRetries: 0 })
  } catch (error) {
    const status = error && typeof error === 'object' && 'status' in error
      ? (error as { status?: unknown }).status
      : undefined
    if (status === 401) {
      throw new Error('Anthropic rejected this API key. Check the key and try again.')
    }
    throw new Error('Could not verify the Anthropic API key. Check your connection and account access, then try again.')
  }
}

interface ClaudeCliAuthStatus {
  loggedIn: boolean
  authMethod?: string
}

const claudeCliAuthStatusCache = new Map<string, {
  expiresAt: number
  promise: Promise<ClaudeCliAuthStatus | null>
}>()

export function clearClaudeCliAuthStatusCache(homePath?: string): void {
  if (homePath) claudeCliAuthStatusCache.delete(homePath)
  else claudeCliAuthStatusCache.clear()
}

/**
 * Ask the native `claude auth status --json` for the authoritative login state.
 * This is the source of truth because Claude Code stores OAuth credentials in the
 * OS keychain on macOS (not `~/.claude/.credentials.json`), so a file check alone
 * reports "not connected" even when the user is logged in.
 */
async function readClaudeCliAuthStatus(env: NodeJS.ProcessEnv): Promise<ClaudeCliAuthStatus | null> {
  // The CLI reads machine-global credentials (macOS keychain), which is not
  // scoped to CLAUDE_CONFIG_DIR. Let hermetic tests opt out of the probe.
  if (env.RADIUS_CLAUDE_SKIP_CLI_AUTH === '1') {
    return null
  }
  const homePath = getUserClaudeCodeHome(env)
  const now = Date.now()
  const cached = claudeCliAuthStatusCache.get(homePath)
  if (cached && cached.expiresAt > now) return cached.promise

  const promise = (async (): Promise<ClaudeCliAuthStatus | null> => {
    const binary = await resolveAvailableClaudeCodePath()
    if (!binary) return null
    try {
      const { stdout } = await execFileAsync(binary, ['auth', 'status', '--json'], {
        env: { ...env, CLAUDE_CONFIG_DIR: homePath },
        timeout: 8000,
        maxBuffer: 1024 * 1024,
      })
      const parsed = JSON.parse(stdout) as Record<string, unknown>
      return {
        loggedIn: parsed.loggedIn === true,
        ...(typeof parsed.authMethod === 'string' ? { authMethod: parsed.authMethod } : {}),
      }
    } catch {
      return null
    }
  })()
  claudeCliAuthStatusCache.set(homePath, {
    expiresAt: now + CLAUDE_CLI_AUTH_STATUS_CACHE_MS,
    promise,
  })
  return promise
}

/** Fallback file check for OAuth tokens (used when the CLI status is unavailable). */
async function hasNativeOauthCredentialsFile(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const record = await readJsonRecord(getUserClaudeCodeAuthPath(env))
  const oauth = record.claudeAiOauth
  if (oauth && typeof oauth === 'object' && typeof (oauth as { accessToken?: unknown }).accessToken === 'string') {
    return true
  }
  const serialized = JSON.stringify(record)
  return /"(accessToken|refreshToken)"\s*:\s*"[^"]+"/.test(serialized)
}

export async function getUserClaudeCodeConfigStatus(
  env: NodeJS.ProcessEnv = process.env,
  options: { allowApiKey?: boolean; allowOauth?: boolean; secretValues?: Record<string, string> } = {},
): Promise<ClaudeCodeUserConfigStatus> {
  const homePath = getUserClaudeCodeHome(env)
  const settingsPath = getUserClaudeCodeSettingsPath(env)
  const authPath = getUserClaudeCodeAuthPath(env)

  if (options.allowApiKey !== false && options.secretValues?.apiKey?.trim()) {
    return {
      connected: true,
      credentialSource: 'secure-store',
      credentialType: 'api-key',
      description: 'Claude Code will use the encrypted Radius API key and settings from the selected profile.',
      providerLabel: 'Anthropic',
      authLabel: 'API key',
      homePath,
      settingsPath,
      authPath,
    }
  }

  if (options.allowApiKey !== false && await readRadiusApiKey(env)) {
    return {
      connected: true,
      credentialSource: 'auth-file',
      credentialType: 'api-key',
      description: 'Claude Code will use the saved Anthropic API key and settings from the selected profile.',
      providerLabel: 'Anthropic',
      authLabel: 'API key',
      homePath,
      settingsPath,
      authPath,
    }
  }

  // Authoritative: the native CLI reports login state from the OS keychain
  // (macOS) or credential file, whichever the platform uses.
  if (options.allowOauth !== false) {
    const cliStatus = await readClaudeCliAuthStatus(env)
    if (cliStatus?.loggedIn) {
      const isOauth = cliStatus.authMethod !== 'apiKey' && cliStatus.authMethod !== 'api-key'
      return {
        connected: true,
        credentialSource: 'auth-file',
        credentialType: isOauth ? 'oauth' : 'api-key',
        description: isOauth
          ? 'Claude Code will use your Claude subscription login.'
          : 'Claude Code will use the Anthropic API key from your Claude Code login.',
        providerLabel: isOauth ? 'Claude' : 'Anthropic',
        authLabel: isOauth ? 'Claude account' : 'API key',
        homePath,
        settingsPath,
        authPath,
      }
    }

    // Fallback: some platforms/builds persist OAuth tokens to the credential file.
    if (await hasNativeOauthCredentialsFile(env)) {
      return {
        connected: true,
        credentialSource: 'auth-file',
        credentialType: 'oauth',
        description: 'Claude Code will use your Claude subscription login.',
        providerLabel: 'Claude',
        authLabel: 'Claude account',
        homePath,
        settingsPath,
        authPath,
      }
    }
  }

  return {
    connected: false,
    credentialSource: 'none',
    credentialType: 'none',
    description: 'Run claude login or save an Anthropic API key to set up the Claude Code harness.',
    providerLabel: 'Not configured',
    authLabel: 'Needs login',
    homePath,
    settingsPath,
    authPath,
  }
}

/**
 * Build the environment for the Claude Agent SDK subprocess. Respects native
 * `~/.claude` auth; injects the Radius-saved API key only when present.
 *
 * The SDK passes this env to the CLI *instead of* `process.env`, so it has to
 * carry a usable PATH — every Bash tool call the agent makes resolves binaries
 * through it. Passing an explicit `env` opts out of the login-shell probe,
 * which keeps callers that supply a fixture env deterministic.
 */
export async function buildClaudeCodeEnv(args: {
  cwd?: string
  env?: NodeJS.ProcessEnv
  activeSetupLaneId?: string
  homeMode?: ClaudeCodeHomeMode
  disableExperimentalBetas?: boolean
  secretValues?: Record<string, string>
} = {}): Promise<NodeJS.ProcessEnv> {
  const sourceEnv = await getShellEnhancedProcessEnv(args.env ?? process.env)
  const homeMode = args.homeMode
    ?? (args.activeSetupLaneId === 'claude-api-key'
      ? 'radius-api-key'
      : 'user')
  const scopedEnv = scopeClaudeCodeEnvToHome(homeMode, sourceEnv)
  const env: NodeJS.ProcessEnv = {
    ...scopedEnv,
    CLAUDE_AGENT_SDK_CLIENT_APP: 'radius-browser',
    // Agent SDK 0.3.233 removed task/Todo tools from the default surface for
    // current Claude models. Radius renders these events as native plan/task
    // progress, so preserve the pre-upgrade tool surface unless the user has
    // explicitly configured otherwise.
    CLAUDE_CODE_ENABLE_TODO_TOOLS: scopedEnv.CLAUDE_CODE_ENABLE_TODO_TOOLS ?? '1',
  }
  if (args.disableExperimentalBetas) {
    env.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS = '1'
  }
  if (homeMode === 'radius-oauth') {
    delete env.ANTHROPIC_API_KEY
    return env
  }
  if (homeMode === 'radius-api-key') {
    const apiKey = args.secretValues?.apiKey?.trim() || await readRadiusApiKey(scopedEnv)
    if (apiKey) env.ANTHROPIC_API_KEY = apiKey
  }
  return env
}
