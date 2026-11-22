import { homedir } from 'node:os'

import { CodexAppServerClient, type CodexAppServerClientOptions } from './app-server-client.ts'
import { resolveCodexAppServerEnv, type CodexHomeMode } from './user-config.ts'

/**
 * Codex on another Mac is not signed in there. Radius keeps a ChatGPT sign-in
 * of its own for this in a Codex home on this Mac, where Codex itself signs in
 * and renews it, and lends the remote process its current access token over
 * the connection: Codex accepts a token supplied by its host, and asks the
 * host for another when that one stops working. The refresh token never
 * leaves this Mac, and nothing is stored on the other one.
 */
export const CODEX_OTHER_MACS_HOME_MODE: CodexHomeMode = 'radius-other-macs'

export const CODEX_REMOTE_AUTH_MISSING_MESSAGE
  = 'Codex has no sign-in to use on another Mac. Tell the person to open Radius Settings, AI, Other Macs and choose Sign In for Codex.'

/** What Codex takes as a sign-in supplied by its host (`account/login/start` with `chatgptAuthTokens`). */
export interface LentCodexSignIn {
  accessToken: string
  chatgptAccountId: string
  chatgptPlanType: string | null
}

type AuthStatusClient = Pick<CodexAppServerClient, 'initialize' | 'request' | 'close'>

export interface LendCodexSignInOptions {
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  clientFactory?: (options: CodexAppServerClientOptions) => AuthStatusClient
}

const OPENAI_AUTH_CLAIM = 'https://api.openai.com/auth'

/**
 * The account a ChatGPT access token is for, read from the token itself.
 * Nothing is verified here: the token is passed on as it is, and whoever
 * accepts it checks it.
 */
export function chatgptAccountOfToken(accessToken: string): { accountId: string; planType: string | null } | null {
  const payload = accessToken.split('.')[1]
  if (!payload) return null
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    const auth = claims && typeof claims === 'object' ? (claims as Record<string, unknown>)[OPENAI_AUTH_CLAIM] : null
    if (!auth || typeof auth !== 'object') return null
    const { chatgpt_account_id: accountId, chatgpt_plan_type: planType } = auth as Record<string, unknown>
    if (typeof accountId !== 'string' || !accountId.trim()) return null
    return { accountId: accountId.trim(), planType: typeof planType === 'string' && planType.trim() ? planType.trim() : null }
  } catch {
    return null
  }
}

/**
 * The current access token of the sign-in kept for other Macs, renewed by
 * Codex when it is due. Null when nobody has signed in.
 */
export async function lendCodexSignIn(options: LendCodexSignInOptions = {}): Promise<LentCodexSignIn | null> {
  const cwd = homedir()
  const env = await resolveCodexAppServerEnv({ cwd, env: options.env, homeMode: CODEX_OTHER_MACS_HOME_MODE })
  const client = options.clientFactory?.({ cwd, env }) ?? new CodexAppServerClient({ cwd, env })
  try {
    await client.initialize()
    const status = await client.request<{ authMethod?: unknown; authToken?: unknown }>(
      'getAuthStatus',
      { includeToken: true, refreshToken: true },
      { timeoutMs: options.timeoutMs ?? 30_000 },
    )
    if (status?.authMethod !== 'chatgpt' || typeof status.authToken !== 'string' || !status.authToken) return null
    const account = chatgptAccountOfToken(status.authToken)
    if (!account) return null
    return { accessToken: status.authToken, chatgptAccountId: account.accountId, chatgptPlanType: account.planType }
  } finally {
    client.close()
  }
}
