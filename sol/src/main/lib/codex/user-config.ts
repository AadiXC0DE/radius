import { access, chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { getShellEnhancedProcessEnv } from '@main/lib/process-env'

export type CodexUserConfigOpenTarget = 'config-file' | 'auth-file' | 'home'

const CODEX_CONFIG_TEMPLATE = [
  '# Codex configuration',
  '# Sol launches the bundled Codex app-server with this CODEX_HOME.',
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
  return env
}

export async function resolveCodexAppServerEnv(args: {
  cwd?: string
  env?: NodeJS.ProcessEnv
} = {}): Promise<NodeJS.ProcessEnv> {
  const sourceEnv = args.env ?? process.env
  const env = sourceEnv === process.env
    ? await getShellEnhancedProcessEnv(sourceEnv)
    : { ...sourceEnv }
  return buildCodexAppServerEnv({ cwd: args.cwd, env })
}
