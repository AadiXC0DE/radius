import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  REMOTE_TOKEN_KEYCHAIN_SERVICE,
  parseStoredRemoteToken,
  readKeychainItem,
} from '@main/lib/claude-code/remote-auth.ts'
import { runCodexAppServerAccountLogin } from '@main/lib/codex/account-login.ts'
import { chatgptAccountOfToken } from '@main/lib/codex/remote-auth.ts'
import { createCloudAgentsClient, cloudAgentsBaseUrl, type CloudAgentsClient } from './client.ts'

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000

/**
 * If the user already signed into Claude for Other Macs before Cloud Macs were
 * enabled (so macOS Keychain holds `Radius Remote Claude Code`, but the Cloud
 * Agents control plane has no active `claude` credential yet), upload that
 * existing long-lived setup-token with `ifMissing: true` so Cloud Mac chats
 * work without forcing a sign-out / sign-in cycle and without ever overwriting
 * a newer sign-in uploaded from another Mac.
 */
export async function backfillRemoteClaudeCredentialIfMissing(options: {
  client: Pick<CloudAgentsClient, 'status' | 'putClaudeCredential'>
  readKeychain?: (service: string) => Promise<string | null>
  now?: () => number
  signal?: AbortSignal
}): Promise<'already-present' | 'backfilled' | 'missing-local' | 'expired-local' | 'aborted'> {
  if (options.signal?.aborted) return 'aborted'
  const nowMs = (options.now ?? Date.now)()
  const status = await options.client.status({ signal: options.signal })
  if (options.signal?.aborted) return 'aborted'
  if (status.credentials.some((c) => c.provider === 'claude' && c.state !== 'expired')) {
    return 'already-present'
  }

  const observedAuditId = status.audit.reduce((max, event) => Math.max(max, event.id ?? 0), 0)

  const raw = await (options.readKeychain ?? readKeychainItem)(REMOTE_TOKEN_KEYCHAIN_SERVICE)
  if (options.signal?.aborted) return 'aborted'
  const stored = parseStoredRemoteToken(raw)
  if (!stored) return 'missing-local'
  if (stored.expiresAt !== undefined && stored.expiresAt <= nowMs) return 'expired-local'

  await options.client.putClaudeCredential(
    {
      accessToken: stored.token,
      expiresAt: stored.expiresAt ?? nowMs + ONE_YEAR_MS,
      ifMissing: true,
      expectedAuditId: observedAuditId,
      ...(stored.savedAt !== undefined ? { localSavedAt: stored.savedAt } : {}),
    },
    { signal: options.signal },
  )
  return 'backfilled'
}

/**
 * Syncs Claude (`setup-token`) and Codex OAuth credentials from the primary
 * Mac's Settings sign-in flow up to the GCP Credential Control Plane
 * (KMS-sealed, Device PoP authenticated) so both Radius Cloud VMs and
 * unattended Amika Macs can use the external Egress Gateway.
 *
 * Single-owner refresh invariant for Codex: ChatGPT refresh tokens are
 * single-use. Cloud sync NEVER reads or deletes local `radius-other-macs`'s
 * `auth.json` — it only consumes a separate dedicated cloud OAuth grant
 * (`RADIUS_CLOUD_CODEX_AUTH_PATH` or an explicit `tokens` argument), so local
 * Other Macs lending and the cloud advisory-locked refresher never collide.
 */
export interface CodexAuthJsonTokens {
  accessToken: string
  refreshToken: string
  chatgptAccountId: string
  chatgptPlanType: string | null
  expiresAt: number
}

function jwtExpMs(token: string, fallbackMs: number): number {
  const payload = token.split('.')[1]
  if (!payload) return fallbackMs
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: unknown }
    if (typeof parsed.exp === 'number' && Number.isFinite(parsed.exp)) return parsed.exp * 1000
  } catch {
    // ignore
  }
  return fallbackMs
}

export function parseCodexAuthJsonForCloudSync(rawJson: string, nowMs: number = Date.now()): CodexAuthJsonTokens | null {
  try {
    const parsed = JSON.parse(rawJson) as {
      tokens?: { access_token?: unknown; refresh_token?: unknown; id_token?: unknown }
    }
    const accessToken = parsed.tokens?.access_token
    const refreshToken = parsed.tokens?.refresh_token
    if (typeof accessToken !== 'string' || !accessToken || typeof refreshToken !== 'string' || !refreshToken) {
      return null
    }
    const account = chatgptAccountOfToken(accessToken)
    if (!account) return null
    return {
      accessToken,
      refreshToken,
      chatgptAccountId: account.accountId,
      chatgptPlanType: account.planType,
      expiresAt: jwtExpMs(accessToken, nowMs + 8 * 24 * 60 * 60 * 1000),
    }
  } catch {
    return null
  }
}

export function resolveCodexCloudAuthPath(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.RADIUS_CLOUD_CODEX_AUTH_PATH?.trim()
  return explicit || null
}

export async function readCodexOtherMacsTokensForCloudSync(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CodexAuthJsonTokens | null> {
  const authPath = resolveCodexCloudAuthPath(env)
  if (!authPath) return null
  try {
    const raw = await readFile(authPath, 'utf8')
    return parseCodexAuthJsonForCloudSync(raw)
  } catch {
    return null
  }
}

export interface CredentialCloudSyncDeps {
  getClient?: () => CloudAgentsClient | null
  getWorkOSAccessToken?: () => Promise<string | null>
  /** Optional interactive WorkOS step-up re-auth hook when first-device bootstrap needs fresh auth_time. */
  onStepUpAuthRequired?: (signal?: AbortSignal) => Promise<boolean>
  env?: NodeJS.ProcessEnv
  /**
   * When true (default), removes the local auth.json after transferring a
   * single-use Codex refresh token to GCP so two places never rotate one grant.
   */
  transferCodexGrantOwnership?: boolean
  /** True in packaged Radius builds; combined with `releaseChannel === 'nightly'` to enable pre-GA Cloud Mac credential sync. */
  isPackaged?: boolean
  /** Release channel from build metadata (`nightly` enables pre-GA Cloud Macs; `stable` stays off until GA). */
  releaseChannel?: string | null
}

export function createCredentialCloudSync(deps: CredentialCloudSyncDeps = {}) {
  const transferOwnership = deps.transferCodexGrantOwnership ?? true

  function resolveClient(): CloudAgentsClient | null {
    if (deps.getClient) return deps.getClient()
    const baseUrl = cloudAgentsBaseUrl(deps.env ?? process.env, {
      isPackaged: deps.isPackaged,
      releaseChannel: deps.releaseChannel,
    })
    if (!baseUrl) return null
    return createCloudAgentsClient({
      baseUrl,
      getWorkOSAccessToken: deps.getWorkOSAccessToken,
      onStepUpAuthRequired: deps.onStepUpAuthRequired,
    })
  }

  return {
    async syncClaudeSignIn(
      input: { token: string; expiresAt: number; accountEmail?: string },
      options: { signal?: AbortSignal } = {},
    ): Promise<boolean> {
      const client = resolveClient()
      if (!client) return false
      await client.putClaudeCredential(
        {
          accessToken: input.token,
          expiresAt: input.expiresAt,
          ...(input.accountEmail ? { accountEmail: input.accountEmail } : {}),
        },
        options,
      )
      return true
    },

    async syncClaudeSignOut(): Promise<boolean> {
      const client = resolveClient()
      if (!client) return false
      await client.deleteCredential('claude')
      return true
    },

    async syncCodexSignIn(tokens?: CodexAuthJsonTokens | null): Promise<boolean> {
      const client = resolveClient()
      if (!client) return false
      const readFromDisk = tokens === undefined
      const resolved = tokens ?? (await readCodexOtherMacsTokensForCloudSync(deps.env))
      if (!resolved) return false
      await client.putCodexCredential({
        accessToken: resolved.accessToken,
        refreshToken: resolved.refreshToken,
        chatgptAccountId: resolved.chatgptAccountId,
        chatgptPlanType: resolved.chatgptPlanType,
        expiresAt: resolved.expiresAt,
      })
      if (readFromDisk && transferOwnership) {
        const cloudAuthPath = resolveCodexCloudAuthPath(deps.env)
        if (cloudAuthPath) {
          // Remove only the dedicated temporary cloud OAuth file; local Other Macs stays intact.
          await rm(cloudAuthPath, { force: true }).catch(() => {})
        }
      }
      return true
    },

    /**
     * Mints a dedicated ChatGPT OAuth grant inside an ephemeral temp CODEX_HOME,
     * uploads it to the GCP Control Plane (sole owner of the single-use refresh
     * token), and deletes the temporary folder immediately so local Other Macs
     * (`radius-other-macs`) keeps its own untouched grant.
     */
    async syncCodexViaDedicatedGrant(options: {
      openExternal?: (url: string) => Promise<void> | void
      signal?: AbortSignal
      runLogin?: (tempHome: string) => Promise<void>
    } = {}): Promise<boolean> {
      const client = resolveClient()
      if (!client) return false
      const tempHome = await mkdtemp(join(tmpdir(), 'radius-codex-cloud-grant-'))
      try {
        if (options.runLogin) {
          await options.runLogin(tempHome)
        } else {
          // Override ALL Codex home env vars so `getUserCodexHome()` strictly isolates
          // this dedicated cloud login to `tempHome` and never mutates the local login (#36).
          await runCodexAppServerAccountLogin({
            env: {
              ...(deps.env ?? process.env),
              CODEX_HOME: tempHome,
              BROWSER_SHELL_USER_CODEX_HOME: tempHome,
              BROWSER_SHELL_RADIUS_CODEX_HOME: tempHome,
            },
            homeMode: 'user',
            signal: options.signal,
            ...(options.openExternal ? { openExternal: options.openExternal } : {}),
          })
        }
        if (options.signal?.aborted) return false
        const raw = await readFile(join(tempHome, 'auth.json'), 'utf8')
        const parsed = parseCodexAuthJsonForCloudSync(raw)
        if (!parsed) return false
        await client.putCodexCredential(
          {
            accessToken: parsed.accessToken,
            refreshToken: parsed.refreshToken,
            chatgptAccountId: parsed.chatgptAccountId,
            chatgptPlanType: parsed.chatgptPlanType,
            expiresAt: parsed.expiresAt,
          },
          { signal: options.signal },
        )
        return true
      } finally {
        await rm(tempHome, { recursive: true, force: true }).catch(() => {})
      }
    },

    async syncCodexSignOut(): Promise<boolean> {
      const client = resolveClient()
      if (!client) return false
      await client.deleteCredential('codex')
      return true
    },
  }
}
