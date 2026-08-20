import { homedir } from 'node:os'

import { openUrlInDefaultBrowser } from '@main/lib/agent-runtime/open-path.ts'

import {
  CodexAppServerClient,
  type CodexAppServerClientOptions,
  type CodexJsonRpcMessage,
} from './app-server-client.ts'
import {
  resolveCodexAppServerEnv,
  type CodexHomeMode,
} from './user-config.ts'

const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1000

type CodexLoginClient = Pick<CodexAppServerClient, 'initialize' | 'request' | 'close'> & {
  on(event: 'notification', listener: (message: CodexJsonRpcMessage) => void): unknown
  off?(event: 'notification', listener: (message: CodexJsonRpcMessage) => void): unknown
}

export interface RunCodexAppServerAccountLoginOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  homeMode?: CodexHomeMode
  timeoutMs?: number
  signal?: AbortSignal
  clientFactory?: (options: CodexAppServerClientOptions) => CodexLoginClient
  openExternal?: (url: string) => Promise<void> | void
}

interface CodexLoginStartResponse {
  loginId: string
  authUrl: string
}

function createCodexLoginAbortError(): Error {
  const error = new Error('Codex login canceled.')
  error.name = 'AbortError'
  return error
}

function throwIfCodexLoginAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw createCodexLoginAbortError()
}

async function awaitCodexLoginStep<T>(
  step: () => Promise<T> | T,
  signal: AbortSignal | undefined,
): Promise<T> {
  throwIfCodexLoginAborted(signal)
  if (!signal) return await step()

  return await new Promise<T>((resolve, reject) => {
    let settled = false
    const finish = (callback: () => void) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      callback()
    }
    const onAbort = () => {
      finish(() => reject(createCodexLoginAbortError()))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve().then(step).then(
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    )
    if (signal.aborted) onAbort()
  })
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function parseLoginStartResponse(response: unknown): CodexLoginStartResponse {
  const record = asRecord(response)
  const loginId = optionalString(record?.loginId)
  const authUrl = optionalString(record?.authUrl)
  if (!loginId || !authUrl) {
    throw new Error('Codex app-server did not return a browser login URL.')
  }

  const parsedUrl = new URL(authUrl)
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error(`Codex app-server returned an unsupported login URL protocol: ${parsedUrl.protocol}`)
  }
  return { loginId, authUrl }
}

function notificationLoginError(params: Record<string, unknown>): Error | null {
  const error = asRecord(params.error)
  const message = optionalString(error?.message) ?? optionalString(params.error)
  return message ? new Error(`Codex login failed: ${message}`) : null
}

interface LoginCompletionWaiter {
  promise: Promise<void>
  cancel(): void
}

function createLoginCompletionWaiter(
  client: CodexLoginClient,
  loginId: string,
  timeoutMs: number,
): LoginCompletionWaiter {
  let cancelWaiter = () => {}
  const promise = new Promise<void>((resolve, reject) => {
    let settled = false
    let timeout: NodeJS.Timeout | null = null
    const cleanup = () => {
      if (timeout) clearTimeout(timeout)
      client.off?.('notification', onNotification)
    }
    const finish = (callback: () => void) => {
      if (settled) return
      settled = true
      cleanup()
      callback()
    }
    const onNotification = (message: CodexJsonRpcMessage) => {
      if (message.method !== 'account/login/completed') return
      const params = asRecord(message.params) ?? {}
      const notificationLoginId = optionalString(params.loginId)
      if (notificationLoginId && notificationLoginId !== loginId) return
      const error = notificationLoginError(params)
      finish(() => {
        if (error) reject(error)
        else resolve()
      })
    }

    client.on('notification', onNotification)
    timeout = setTimeout(() => {
      finish(() => {
        reject(new Error('Codex login timed out. Finish the browser sign-in and try again.'))
      })
    }, timeoutMs)
    cancelWaiter = () => {
      finish(() => {
        resolve()
      })
    }
  })
  return {
    promise,
    cancel: () => cancelWaiter(),
  }
}

async function cancelLogin(client: CodexLoginClient, loginId: string | null): Promise<void> {
  if (!loginId) return
  try {
    await client.request('account/login/cancel', { loginId })
  } catch {
    // Best effort; the login may have completed or the app-server may already be closed.
  }
}

export async function runCodexAppServerAccountLogin(
  options: RunCodexAppServerAccountLoginOptions = {},
): Promise<void> {
  const cwd = options.cwd ?? homedir()
  const env = await awaitCodexLoginStep(
    () => resolveCodexAppServerEnv({
      cwd,
      env: options.env,
      homeMode: options.homeMode,
    }),
    options.signal,
  )
  const client = options.clientFactory?.({ cwd, env }) ?? new CodexAppServerClient({ cwd, env })
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS
  let loginId: string | null = null
  let completed = false
  let completion: LoginCompletionWaiter | null = null

  try {
    await awaitCodexLoginStep(() => client.initialize(), options.signal)
    const login = parseLoginStartResponse(await awaitCodexLoginStep(
      () => client.request('account/login/start', { type: 'chatgpt' }),
      options.signal,
    ))
    loginId = login.loginId
    const completionWaiter = createLoginCompletionWaiter(client, login.loginId, timeoutMs)
    completion = completionWaiter
    console.info('[codex:settings:login] app-server account login started', {
      loginId: login.loginId,
      authUrlHost: new URL(login.authUrl).host,
    })
    await awaitCodexLoginStep(
      () => (options.openExternal ?? openUrlInDefaultBrowser)(login.authUrl),
      options.signal,
    )
    await awaitCodexLoginStep(() => completionWaiter.promise, options.signal)
    completed = true
  } catch (error) {
    completion?.cancel()
    throw error
  } finally {
    completion?.cancel()
    if (!completed) await cancelLogin(client, loginId)
    client.close()
  }
}
