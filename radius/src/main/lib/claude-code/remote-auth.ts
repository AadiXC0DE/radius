import { execFile } from 'node:child_process'
import { homedir, userInfo } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/**
 * Sign-in for a Claude Code process on another Mac. Nothing is stored there:
 * the credential is handed to the process when it starts (on stdin, see
 * remote-spawn.ts) and is gone when it exits.
 *
 * In order:
 * 1. Whatever this Radius already signs Claude Code in with through the
 *    environment (an API key from Settings, a gateway token, an OAuth token).
 * 2. A long-lived token the person stored for other Macs: the output of
 *    `claude setup-token`, kept in this Mac's keychain under
 *    `Radius Remote Claude Code`.
 * 3. With `RADIUS_CLAUDE_REMOTE_LEND_LOGIN=1`, this Mac's current Claude login
 *    access token. It is short-lived and the refresh token never leaves here.
 */
export const REMOTE_TOKEN_KEYCHAIN_SERVICE = 'Radius Remote Claude Code'
const CLAUDE_LOGIN_KEYCHAIN_SERVICE = 'Claude Code-credentials'

/** Sign-in variables that mean the same thing on any Mac. */
const PORTABLE_AUTH_VARIABLES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'] as const

export interface RemoteClaudeAuth {
  env: Record<string, string>
  source: 'session-environment' | 'stored-token' | 'lent-login'
}

export interface RemoteAuthDependencies {
  /** Reads this user's generic password for a service from this Mac's keychain; null when there is none. */
  readKeychain?: (service: string) => Promise<string | null>
  now?: () => number
}

/**
 * Items are looked up by service and account, as Claude Code stores its login:
 * a service can hold entries for other accounts, and the first match by
 * service alone need not be this user's.
 */
async function readKeychainPassword(service: string): Promise<string | null> {
  if (process.platform !== 'darwin') return null
  let account: string
  try {
    account = userInfo().username
  } catch {
    return null
  }
  try {
    const { stdout } = await execFileAsync('/usr/bin/security', ['find-generic-password', '-s', service, '-a', account, '-w'], {
      timeout: 10_000,
      maxBuffer: 1024 * 1024,
    })
    return stdout.trim() || null
  } catch {
    return null
  }
}

function isLocalEndpoint(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
  } catch {
    return true
  }
}

function usesDefaultClaudeHome(sessionEnv: NodeJS.ProcessEnv): boolean {
  const configured = sessionEnv.CLAUDE_CONFIG_DIR?.trim()
  return !configured || path.resolve(configured) === path.join(homedir(), '.claude')
}

export async function resolveRemoteClaudeAuth(
  sessionEnv: NodeJS.ProcessEnv,
  processEnv: NodeJS.ProcessEnv = process.env,
  dependencies: RemoteAuthDependencies = {},
): Promise<RemoteClaudeAuth | null> {
  const readKeychain = dependencies.readKeychain ?? readKeychainPassword
  const now = dependencies.now ?? Date.now

  const explicit = processEnv.RADIUS_CLAUDE_REMOTE_OAUTH_TOKEN?.trim()
  if (explicit) return { env: { CLAUDE_CODE_OAUTH_TOKEN: explicit }, source: 'session-environment' }

  const fromSession: Record<string, string> = {}
  for (const name of PORTABLE_AUTH_VARIABLES) {
    const value = sessionEnv[name]?.trim()
    if (value) fromSession[name] = value
  }
  if (Object.keys(fromSession).length > 0) {
    // A gateway on this Mac's loopback is not reachable from another Mac.
    const baseUrl = sessionEnv.ANTHROPIC_BASE_URL?.trim()
    if (baseUrl && isLocalEndpoint(baseUrl)) return null
    if (baseUrl) fromSession.ANTHROPIC_BASE_URL = baseUrl
    return { env: fromSession, source: 'session-environment' }
  }

  const stored = await readKeychain(REMOTE_TOKEN_KEYCHAIN_SERVICE)
  if (stored) return { env: { CLAUDE_CODE_OAUTH_TOKEN: stored }, source: 'stored-token' }

  if (processEnv.RADIUS_CLAUDE_REMOTE_LEND_LOGIN === '1' && usesDefaultClaudeHome(sessionEnv)) {
    const login = await readKeychain(CLAUDE_LOGIN_KEYCHAIN_SERVICE)
    if (login) {
      try {
        const parsed = JSON.parse(login) as { claudeAiOauth?: { accessToken?: unknown; expiresAt?: unknown } }
        const token = parsed.claudeAiOauth?.accessToken
        const expiresAt = parsed.claudeAiOauth?.expiresAt
        // An expired token would only produce a confusing failure on the other Mac.
        if (typeof token === 'string' && token && (typeof expiresAt !== 'number' || expiresAt > now() + 60_000)) {
          return { env: { CLAUDE_CODE_OAUTH_TOKEN: token }, source: 'lent-login' }
        }
      } catch {
        // Not the shape Claude Code writes: nothing to lend.
      }
    }
  }
  return null
}

export const REMOTE_AUTH_MISSING_MESSAGE =
  'Claude Code has no sign-in to use on another Mac. Run `claude setup-token`, then store the token with: '
  + `security add-generic-password -U -s "${REMOTE_TOKEN_KEYCHAIN_SERVICE}" -a "$USER" -w`
