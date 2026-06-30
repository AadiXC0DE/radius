import {
  PI_OPENAI_CODEX_PROVIDER_ID,
  getPiAuthPath,
  isPiOAuthCredential,
  readPiAuthFile,
  refreshPiOAuthProviderAuth,
} from '@main/lib/pi/pi-auth'

import type { CodexAppServerClient } from './app-server-client.ts'

const OPENAI_CODEX_AUTH_CLAIM = 'https://api.openai.com/auth'
const DEFAULT_REFRESH_SKEW_MS = 5 * 60 * 1000

export interface CodexBridgeAuthTokens {
  accessToken: string
  chatgptAccountId: string
  chatgptPlanType: string | null
}

export interface ReadPiCodexBridgeAuthTokensOptions {
  authPath?: string
  forceRefresh?: boolean
  refreshSkewMs?: number
}

export type CodexBridgeAuthTokenReader = (
  options?: ReadPiCodexBridgeAuthTokensOptions,
) => Promise<CodexBridgeAuthTokens | null>

export interface CodexBridgePiAuthOptions extends ReadPiCodexBridgeAuthTokensOptions {
  tokenReader?: CodexBridgeAuthTokenReader
}

export type CodexBridgePiAuthResult =
  | { ok: true }
  | { ok: false; message: string }

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return null

  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

function chatgptAccountIdFromToken(token: string): string {
  const payload = decodeJwtPayload(token)
  const auth = payload?.[OPENAI_CODEX_AUTH_CLAIM]
  if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return ''
  const accountId = (auth as { chatgpt_account_id?: unknown }).chatgpt_account_id
  return typeof accountId === 'string' ? accountId.trim() : ''
}

function shouldRefreshCredential(
  credential: Record<string, unknown>,
  options: ReadPiCodexBridgeAuthTokensOptions,
): boolean {
  if (options.forceRefresh) return true
  const expires = credential.expires
  if (typeof expires !== 'number' || !Number.isFinite(expires)) return false
  return expires <= Date.now() + (options.refreshSkewMs ?? DEFAULT_REFRESH_SKEW_MS)
}

export async function readPiCodexBridgeAuthTokens(
  options: ReadPiCodexBridgeAuthTokensOptions = {},
): Promise<CodexBridgeAuthTokens | null> {
  const authPath = options.authPath ?? getPiAuthPath()
  let auth = await readPiAuthFile(authPath)
  let credential = auth[PI_OPENAI_CODEX_PROVIDER_ID]
  if (!isPiOAuthCredential(credential)) return null

  if (shouldRefreshCredential(credential as Record<string, unknown>, options)) {
    await refreshPiOAuthProviderAuth(PI_OPENAI_CODEX_PROVIDER_ID, authPath)
    auth = await readPiAuthFile(authPath)
    credential = auth[PI_OPENAI_CODEX_PROVIDER_ID]
    if (!isPiOAuthCredential(credential)) return null
  }

  const credentialRecord = credential as Record<string, unknown>
  const accountId = typeof credentialRecord.accountId === 'string' && credentialRecord.accountId.trim()
    ? credentialRecord.accountId.trim()
    : chatgptAccountIdFromToken(credential.access)
  if (!accountId) return null

  const planType = typeof credentialRecord.planType === 'string' && credentialRecord.planType.trim()
    ? credentialRecord.planType.trim()
    : null

  return {
    accessToken: credential.access,
    chatgptAccountId: accountId,
    chatgptPlanType: planType,
  }
}

function tokenReaderFromOptions(options: CodexBridgePiAuthOptions): CodexBridgeAuthTokenReader {
  return options.tokenReader ?? readPiCodexBridgeAuthTokens
}

export function registerCodexBridgePiAuthHandlers(
  client: CodexAppServerClient,
  options: CodexBridgePiAuthOptions = {},
): void {
  client.onServerRequest('account/chatgptAuthTokens/refresh', async () => {
    const tokens = await tokenReaderFromOptions(options)({
      authPath: options.authPath,
      refreshSkewMs: options.refreshSkewMs,
      forceRefresh: true,
    })
    if (!tokens) {
      throw new Error('Sol could not refresh the connected Codex account. Reconnect Codex in Settings > Providers.')
    }
    return tokens
  })
}

export async function loginCodexAppServerWithPiAuth(
  client: CodexAppServerClient,
  options: CodexBridgePiAuthOptions = {},
): Promise<CodexBridgePiAuthResult> {
  let tokens: CodexBridgeAuthTokens | null
  try {
    tokens = await tokenReaderFromOptions(options)({
      authPath: options.authPath,
      refreshSkewMs: options.refreshSkewMs,
      forceRefresh: options.forceRefresh,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      message: `Sol could not refresh the connected Codex account: ${message}`,
    }
  }

  if (!tokens) {
    return {
      ok: false,
      message: 'Connect a Codex account in Settings > Providers before starting Codex Bridge.',
    }
  }

  try {
    await client.request('account/login/start', {
      type: 'chatgptAuthTokens',
      accessToken: tokens.accessToken,
      chatgptAccountId: tokens.chatgptAccountId,
      chatgptPlanType: tokens.chatgptPlanType,
    })
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
