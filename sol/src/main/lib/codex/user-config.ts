import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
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

export async function getUserCodexConfigStatus(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CodexUserConfigStatus> {
  const homePath = getUserCodexHome(env)
  const configPath = getUserCodexConfigPath(env)
  const authPath = getUserCodexAuthPath(env)

  if (nonEmptyEnv('CODEX_API_KEY', env) || nonEmptyEnv('OPENAI_API_KEY', env)) {
    return {
      connected: true,
      credentialSource: 'environment',
      credentialType: 'api-key',
      description: 'Codex will read credentials from the environment and settings from config.toml.',
      homePath,
      configPath,
      authPath,
    }
  }

  const auth = await readCodexAuthClassification(authPath)
  if (auth.credentialType) {
    return {
      connected: true,
      credentialSource: 'auth-file',
      credentialType: auth.credentialType,
      description: 'Codex will read auth.json and config.toml from your Codex home.',
      homePath,
      configPath,
      authPath,
    }
  }

  if (await pathExists(configPath)) {
    return {
      connected: true,
      credentialSource: 'ambient',
      credentialType: 'ambient',
      description: 'Codex config exists. Run codex login if this config still needs auth.',
      homePath,
      configPath,
      authPath,
    }
  }

  return {
    connected: false,
    credentialSource: 'none',
    credentialType: 'none',
    description: 'Create config.toml or run codex login to set up your Codex harness.',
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
