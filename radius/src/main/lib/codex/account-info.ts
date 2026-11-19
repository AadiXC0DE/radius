import { homedir } from 'node:os'

import { CODEX_BRIDGE_DEFAULT_MODEL_ID } from '@shared/codex/codex-bridge-runtime'

import {
  CodexAppServerClient,
  type CodexAppServerClientOptions,
} from './app-server-client.ts'
import { resolveAvailableCodexAppServerCommand } from './binary.ts'
import {
  resolveCodexAppServerEnv,
  type CodexHomeMode,
} from './user-config.ts'

export interface CodexAppServerAccountInfo {
  accountType?: string
  email?: string
  planType?: string
  authMode?: string
  modelProvider?: string
  /**
   * `account/read` reports whether the active Codex provider needs an OpenAI
   * login. Absent when the app-server did not answer `account/read`.
   */
  requiresOpenaiAuth?: boolean
}

/**
 * True when Codex has no account and says its provider needs an OpenAI login:
 * the user has never signed in. A `config.toml` provider that brings its own
 * credentials reports `requiresOpenaiAuth: false` and is not covered here.
 */
export function codexAccountNeedsOpenAiLogin(info: CodexAppServerAccountInfo): boolean {
  return !info.accountType && info.requiresOpenaiAuth === true
}

type CodexMetadataClient = Pick<CodexAppServerClient, 'initialize' | 'request' | 'close'>

export interface RefreshCodexAppServerAccountInfoOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  homeMode?: CodexHomeMode
  model?: string
  timeoutMs?: number
  clientFactory?: (options: CodexAppServerClientOptions) => CodexMetadataClient
  commandResolver?: () => Promise<string | null>
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function accountInfoFromReadResponse(response: unknown): CodexAppServerAccountInfo {
  const root = asRecord(response)
  const requiresOpenaiAuth = typeof root?.requiresOpenaiAuth === 'boolean'
    ? { requiresOpenaiAuth: root.requiresOpenaiAuth }
    : {}
  const account = asRecord(root?.account)
  if (!account) return requiresOpenaiAuth
  const accountType = optionalString(account.type)
  return {
    ...requiresOpenaiAuth,
    ...(accountType ? { accountType } : {}),
    ...(optionalString(account.email) ? { email: optionalString(account.email) } : {}),
    ...(optionalString(account.planType) ? { planType: optionalString(account.planType) } : {}),
    ...(optionalString(account.authMode) ? { authMode: optionalString(account.authMode) } : {}),
  }
}

function modelProviderFromThreadStartResponse(response: unknown): string | undefined {
  const root = asRecord(response)
  const runtimeMetadata = asRecord(root?.runtimeMetadata)
  return optionalString(runtimeMetadata?.modelProvider)
    ?? optionalString(root?.modelProvider)
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => void,
): Promise<T> {
  let timeout: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          onTimeout()
          reject(new Error('Timed out while asking Codex for account info.'))
        }, timeoutMs)
      }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

export async function refreshCodexAppServerAccountInfo(
  options: RefreshCodexAppServerAccountInfoOptions = {},
): Promise<CodexAppServerAccountInfo> {
  const cwd = options.cwd ?? homedir()
  const env = await resolveCodexAppServerEnv({
    cwd,
    env: options.env,
    homeMode: options.homeMode,
  })
  let client: CodexMetadataClient
  if (options.clientFactory) {
    client = options.clientFactory({ cwd, env })
  } else {
    const command = await (options.commandResolver?.() ?? resolveAvailableCodexAppServerCommand())
    if (!command) {
      throw new Error('Codex app-server is not installed yet.')
    }
    client = new CodexAppServerClient({ cwd, env, command })
  }

  const probe = async (): Promise<CodexAppServerAccountInfo> => {
    await client.initialize()

    let accountInfo: CodexAppServerAccountInfo = {}
    try {
      accountInfo = accountInfoFromReadResponse(
        await client.request('account/read', { refreshToken: false }),
      )
    } catch {
      accountInfo = {}
    }

    // Starting a thread succeeds without credentials, so it cannot tell a
    // signed-out user from a working provider. When Codex itself says a login
    // is required there is nothing more to learn from it.
    if (codexAccountNeedsOpenAiLogin(accountInfo)) return accountInfo

    try {
      const response = await client.request('thread/start', {
        model: options.model ?? CODEX_BRIDGE_DEFAULT_MODEL_ID,
        cwd,
        serviceTier: null,
        approvalPolicy: 'never',
        sandbox: 'danger-full-access',
        persistExtendedHistory: false,
      })
      const modelProvider = modelProviderFromThreadStartResponse(response)
      return {
        ...accountInfo,
        ...(modelProvider ? { modelProvider } : {}),
      }
    } catch (error) {
      // Only a real account is worth reporting without a resolved provider;
      // `requiresOpenaiAuth: false` alone says nothing about whether it works.
      const { requiresOpenaiAuth: _requiresOpenaiAuth, ...account } = accountInfo
      if (Object.keys(account).length > 0) return accountInfo
      throw error
    }
  }

  try {
    return await withTimeout(probe(), options.timeoutMs ?? 8000, () => {
      client.close()
    })
  } finally {
    client.close()
  }
}
