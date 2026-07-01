import { access, chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import type {
  BrowserShellAgentCredentialSource,
  BrowserShellAgentCredentialType,
} from '@shared/agent-auth/contracts'

export type CodexUserConfigOpenTarget = 'config-file' | 'auth-file' | 'home'

export interface CodexUserConfigStatus {
  connected: boolean
  credentialSource: BrowserShellAgentCredentialSource
  credentialType: BrowserShellAgentCredentialType
  description: string
  providerLabel: string
  authLabel: string
  homePath: string
  configPath: string
  authPath: string
}

type CodexAuthClassification = {
  credentialType: Extract<BrowserShellAgentCredentialType, 'api-key' | 'oauth'> | null
}

const CODEX_CONFIG_TEMPLATE = [
  '# Codex configuration',
  '# Sol launches the bundled Codex app-server with this CODEX_HOME.',
  '# Add model, model_provider, profiles, MCP servers, and provider config here.',
  '',
].join('\n')

function nonEmptyEnv(name: string, env: NodeJS.ProcessEnv): boolean {
  return Boolean(env[name]?.trim())
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

function stringLooksSecret(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/^YOUR[_-]/i.test(value.trim())
}

function classifyCodexAuthJson(value: unknown): CodexAuthClassification {
  let hasApiKey = false
  let hasToken = false

  const visit = (entry: unknown, keyHint = ''): void => {
    if (hasApiKey && hasToken) return
    if (!entry || typeof entry !== 'object') return
    if (Array.isArray(entry)) {
      for (const item of entry) visit(item, keyHint)
      return
    }

    for (const [key, child] of Object.entries(entry)) {
      const normalizedKey = `${keyHint}.${key}`.toLowerCase()
      if (stringLooksSecret(child)) {
        if (/api[_-]?key|openai_api_key|codex_api_key/.test(normalizedKey)) {
          hasApiKey = true
        }
        if (/access[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?token|token/.test(normalizedKey)) {
          hasToken = true
        }
      } else {
        visit(child, normalizedKey)
      }
    }
  }

  visit(value)
  return {
    credentialType: hasApiKey ? 'api-key' : hasToken ? 'oauth' : null,
  }
}

async function readCodexAuthClassification(authPath: string): Promise<CodexAuthClassification> {
  try {
    const parsed = JSON.parse(await readFile(authPath, 'utf8')) as unknown
    return classifyCodexAuthJson(parsed)
  } catch {
    return { credentialType: null }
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

function parseTomlScalar(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string
    } catch {
      return null
    }
  }
  const unquoted = trimmed.match(/^[A-Za-z0-9_.-]+$/)?.[0]
  return unquoted ?? null
}

async function readCodexConfigProviderLabel(configPath: string): Promise<string | null> {
  try {
    const text = await readFile(configPath, 'utf8')
    for (const rawLine of text.split(/\r?\n/)) {
      const line = stripTomlComment(rawLine)
      const match = line.match(/^model_provider\s*=\s*(.+)$/)
      if (!match) continue
      const provider = parseTomlScalar(match[1] ?? '')
      if (provider) return provider
    }
  } catch {
    return null
  }
  return null
}

function configuredProviderLabel(providerLabel: string | null, connected: boolean): string {
  return providerLabel ?? (connected ? 'openai' : 'Not configured')
}

function authLabelForCredentialType(
  credentialType: BrowserShellAgentCredentialType,
  credentialSource: BrowserShellAgentCredentialSource,
): string {
  if (credentialType === 'api-key') return 'API key'
  if (credentialType === 'oauth') return 'ChatGPT'
  if (credentialSource === 'environment') return 'Environment'
  if (credentialType === 'ambient') return 'Needs login'
  return 'Not configured'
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
  await writeFile(authPath, `${JSON.stringify({ ...auth, OPENAI_API_KEY: trimmedApiKey }, null, 2)}\n`, {
    mode: 0o600,
  })
  try {
    await chmod(authPath, 0o600)
  } catch {
    // Permissions are best-effort on non-POSIX filesystems.
  }
  return authPath
}

export async function getUserCodexConfigStatus(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CodexUserConfigStatus> {
  const homePath = getUserCodexHome(env)
  const configPath = getUserCodexConfigPath(env)
  const authPath = getUserCodexAuthPath(env)
  const providerFromConfig = await readCodexConfigProviderLabel(configPath)

  if (nonEmptyEnv('CODEX_API_KEY', env) || nonEmptyEnv('OPENAI_API_KEY', env)) {
    const credentialSource: BrowserShellAgentCredentialSource = 'environment'
    const credentialType: BrowserShellAgentCredentialType = 'api-key'
    return {
      connected: true,
      credentialSource,
      credentialType,
      description: 'Codex will read credentials from the environment and settings from config.toml.',
      providerLabel: configuredProviderLabel(providerFromConfig, true),
      authLabel: authLabelForCredentialType(credentialType, credentialSource),
      homePath,
      configPath,
      authPath,
    }
  }

  const auth = await readCodexAuthClassification(authPath)
  if (auth.credentialType) {
    const credentialSource: BrowserShellAgentCredentialSource = 'auth-file'
    const credentialType = auth.credentialType
    return {
      connected: true,
      credentialSource,
      credentialType,
      description: 'Codex will read auth.json and config.toml from your Codex home.',
      providerLabel: configuredProviderLabel(providerFromConfig, true),
      authLabel: authLabelForCredentialType(credentialType, credentialSource),
      homePath,
      configPath,
      authPath,
    }
  }

  if (await pathExists(configPath)) {
    const credentialSource: BrowserShellAgentCredentialSource = 'none'
    const credentialType: BrowserShellAgentCredentialType = 'none'
    return {
      connected: false,
      credentialSource,
      credentialType,
      description: 'Codex config exists. Run codex login if this config still needs auth.',
      providerLabel: configuredProviderLabel(providerFromConfig, false),
      authLabel: 'Needs login',
      homePath,
      configPath,
      authPath,
    }
  }

  const credentialSource: BrowserShellAgentCredentialSource = 'none'
  const credentialType: BrowserShellAgentCredentialType = 'none'
  return {
    connected: false,
    credentialSource,
    credentialType,
    description: 'Create config.toml or run codex login to set up your Codex harness.',
    providerLabel: configuredProviderLabel(providerFromConfig, false),
    authLabel: authLabelForCredentialType(credentialType, credentialSource),
    homePath,
    configPath,
    authPath,
  }
}

export function buildCodexAppServerEnv(args: {
  cwd?: string
  env?: NodeJS.ProcessEnv
} = {}): NodeJS.ProcessEnv {
  const sourceEnv = args.env ?? process.env
  const env: NodeJS.ProcessEnv = {
    ...sourceEnv,
    CODEX_HOME: getUserCodexHome(sourceEnv),
    ...(args.cwd ? { CODEX_WORKING_DIR: args.cwd } : {}),
  }
  delete env.CODEX_ACCESS_TOKEN
  delete env.OPENAI_BASE_URL
  return env
}
