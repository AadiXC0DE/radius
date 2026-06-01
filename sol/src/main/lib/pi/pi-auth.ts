import type {
  OAuthAuthInfo,
  OAuthCredentials,
  OAuthPrompt,
} from '@earendil-works/pi-ai/oauth'
import { getOAuthProvider } from '@earendil-works/pi-ai/oauth'
import { createHash, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import path from 'node:path'

import {
  PI_AZURE_OPENAI_PROVIDER_ID,
  getPiInferenceProviderDefinition,
  PI_OPENAI_API_PROVIDER_ID,
  PI_OPENAI_CODEX_PROVIDER_ID,
  type PiInferenceProviderId,
} from '../../../shared/pi/inference-providers.ts'

export { PI_AZURE_OPENAI_PROVIDER_ID, PI_OPENAI_API_PROVIDER_ID, PI_OPENAI_CODEX_PROVIDER_ID }
export const PI_OPENAI_CODEX_PROVIDER_NAME = 'Codex account'
export const PI_OAUTH_TIMEOUT_MS = 5 * 60 * 1000

const PI_OPENAI_CODEX_CALLBACK_HOSTS = ['127.0.0.1', '::1'] as const
const PI_OPENAI_CODEX_PREFERRED_CALLBACK_PORT = 1455
const PI_OPENAI_CODEX_DYNAMIC_PORT_ATTEMPTS = 10
const PI_OPENAI_CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
const PI_OPENAI_CODEX_AUTHORIZE_URL = 'https://auth.openai.com/oauth/authorize'
const PI_OPENAI_CODEX_TOKEN_URL = 'https://auth.openai.com/oauth/token'
const PI_OPENAI_CODEX_SCOPE = 'openid profile email offline_access'
const PI_OPENAI_CODEX_AUTH_CLAIM = 'https://api.openai.com/auth'
const PI_OPENAI_CODEX_SUCCESS_HTML = '<!doctype html><html><head><meta charset="utf-8"><title>Signed in to Codex</title></head><body><h1>Signed in to Codex</h1><p>You may now close this page.</p></body></html>'
const PI_OPENAI_CODEX_LOG_PREFIX = '[browser-shell:pi-auth:openai-codex]'

type PiOpenAICodexLogDetails = Record<string, boolean | number | string | string[] | null | undefined>

function piOpenAICodexErrorHtml(message: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Codex Login Error</title></head><body><h1>Codex Login Error</h1><p>${message}</p></body></html>`
}

function piOpenAICodexLog(message: string, details: PiOpenAICodexLogDetails = {}): void {
  console.info(`${PI_OPENAI_CODEX_LOG_PREFIX} ${message}`, JSON.stringify(details))
}

function piOpenAICodexWarn(message: string, details: PiOpenAICodexLogDetails = {}): void {
  console.warn(`${PI_OPENAI_CODEX_LOG_PREFIX} ${message}`, JSON.stringify(details))
}

function describePiOpenAICodexUrl(value: string): PiOpenAICodexLogDetails {
  try {
    const url = new URL(value)
    return {
      origin: url.origin,
      pathname: url.pathname,
      queryKeys: Array.from(new Set(url.searchParams.keys())).sort(),
    }
  } catch {
    return { invalidUrl: true }
  }
}

function piOpenAICodexErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

type PiApiKeyCredential = {
  type: 'api_key'
  key: string
}

type PiOAuthCredential = {
  type: 'oauth'
} & OAuthCredentials

export type PiAuthCredential = PiApiKeyCredential | PiOAuthCredential
export type PiAuthData = Record<string, PiAuthCredential>

type PiOpenAICodexCallbackResult =
  | { type: 'code'; code: string }
  | { type: 'id_token'; idToken: string }

type PiOpenAICodexCallbackBindFailure = {
  host: string
  port: number
  code?: string
  error: string
}

type PiOpenAICodexCallbackBindSuccess = {
  host: string
  port: number
  server: Server
}

type PiOpenAICodexCallbackBinding = {
  port: number
  redirectUri: string
  servers: Server[]
  boundHosts: string[]
  usedFallbackPort: boolean
  bindFailures: PiOpenAICodexCallbackBindFailure[]
}

type PiOpenAICodexCallbackListenFunction = (
  createCallbackServer: (host: string) => Server,
  host: string,
  port: number,
) => Promise<PiOpenAICodexCallbackBindSuccess | PiOpenAICodexCallbackBindFailure>

export type PiOpenAICodexLocalServerOptions = {
  preferredPort?: number
  dynamicPortAttempts?: number
  hosts?: readonly string[]
}

type PiOpenAICodexLocalServer = {
  port: number
  redirectUri: string
  boundHosts: string[]
  usedFallbackPort: boolean
  bindFailures: PiOpenAICodexCallbackBindFailure[]
  close: () => void
  cancelWait: () => void
  waitForCallback: () => Promise<PiOpenAICodexCallbackResult | null>
}

export interface PiOAuthProviderLoginOptions {
  authPath?: string
  openExternal: (url: string) => Promise<void>
  timeoutMs?: number
  onAuth?: (info: OAuthAuthInfo) => void
  onProgress?: (message: string) => void
  onPrompt?: (prompt: OAuthPrompt) => Promise<string>
}

export type PiOpenAICodexLoginOptions = PiOAuthProviderLoginOptions & {
  callbackServerOptions?: PiOpenAICodexLocalServerOptions
}

function expandTildePath(value: string): string {
  if (value === '~') return homedir()
  if (value.startsWith('~/')) return path.join(homedir(), value.slice(2))
  return value
}

export function getPiAgentDir(): string {
  const envDir = process.env.PI_CODING_AGENT_DIR
  return envDir ? expandTildePath(envDir) : path.join(homedir(), '.pi', 'agent')
}

export function getPiAuthPath(agentDir = getPiAgentDir()): string {
  return path.join(agentDir, 'auth.json')
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error
}

function base64UrlEncode(buffer: Buffer): string {
  return buffer.toString('base64url')
}

function createPiOpenAICodexState(): string {
  return randomBytes(16).toString('hex')
}

function decodePiOpenAICodexJwt(token: string): Record<string, unknown> | null {
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return null

  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

function getPiOpenAICodexAccountId(token: string): string | null {
  const payload = decodePiOpenAICodexJwt(token)
  const auth = payload?.[PI_OPENAI_CODEX_AUTH_CLAIM]
  if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return null
  const accountId = (auth as { chatgpt_account_id?: unknown }).chatgpt_account_id
  return typeof accountId === 'string' && accountId.length > 0 ? accountId : null
}

function getPiOpenAICodexExpires(token: string): number {
  const payload = decodePiOpenAICodexJwt(token)
  const exp = payload?.exp
  if (typeof exp === 'number' && Number.isFinite(exp) && exp > 0) {
    return exp * 1000
  }
  return Date.now() + PI_OAUTH_TIMEOUT_MS
}

export function createPiOpenAICodexCredentialsFromIdToken(idToken: string): OAuthCredentials {
  const accountId = getPiOpenAICodexAccountId(idToken)
  if (!accountId) {
    throw new Error('Failed to extract accountId from OpenAI Codex token.')
  }
  const expires = getPiOpenAICodexExpires(idToken)
  if (expires <= Date.now()) {
    piOpenAICodexWarn('id-token callback rejected because token is expired', {
      expiredMsAgo: Date.now() - expires,
    })
    throw new Error('OpenAI Codex token is already expired. Return to Sol and try connecting again.')
  }

  return {
    access: idToken,
    refresh: idToken,
    expires,
    accountId,
  }
}

function createPiOpenAICodexRedirectUri(port: number): string {
  return `http://localhost:${port}/auth/callback`
}

async function createPiOpenAICodexAuthorizationFlow(
  state: string,
  redirectUri: string,
): Promise<{
  state: string
  verifier: string
  url: string
}> {
  const verifier = base64UrlEncode(randomBytes(32))
  const challenge = base64UrlEncode(createHash('sha256').update(verifier).digest())
  const url = new URL(PI_OPENAI_CODEX_AUTHORIZE_URL)

  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', PI_OPENAI_CODEX_CLIENT_ID)
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('scope', PI_OPENAI_CODEX_SCOPE)
  url.searchParams.set('code_challenge', challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('state', state)
  url.searchParams.set('id_token_add_organizations', 'true')
  url.searchParams.set('codex_cli_simplified_flow', 'true')
  url.searchParams.set('originator', 'pi')

  return { state, verifier, url: url.toString() }
}

export function parsePiOpenAICodexAuthorizationInput(
  input: string,
  expectedState?: string,
): PiOpenAICodexCallbackResult | null {
  const value = input.trim()
  if (!value) return null

  let url: URL | null = null
  try {
    url = new URL(value)
  } catch {
    // Plain code or query-string fallback.
  }

  const searchParams = url?.searchParams ?? (value.includes('=') ? new URLSearchParams(value) : null)
  if (searchParams) {
    const state = searchParams.get('state') ?? undefined
    if (state && expectedState && state !== expectedState) {
      throw new Error('State mismatch')
    }
    const idToken = searchParams.get('id_token')
    if (idToken) return { type: 'id_token', idToken }
    const code = searchParams.get('code')
    if (code) return { type: 'code', code }
  }

  if (value.includes('#')) {
    const [code, state] = value.split('#', 2)
    if (state && expectedState && state !== expectedState) {
      throw new Error('State mismatch')
    }
    return code ? { type: 'code', code } : null
  }

  return { type: 'code', code: value }
}

function sendPiOpenAICodexCallbackResponse(
  response: ServerResponse,
  statusCode: number,
  body: string,
): void {
  response.statusCode = statusCode
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end(body)
}

function formatPiOpenAICodexBindFailures(
  failures: readonly PiOpenAICodexCallbackBindFailure[],
): string[] {
  return failures.map((failure) => `${failure.host}:${failure.port}:${failure.code ?? failure.error}`)
}

async function closePiOpenAICodexServers(servers: readonly Server[]): Promise<void> {
  await Promise.all(servers.map((server) => new Promise<void>((resolve) => {
    if (!server.listening) {
      resolve()
      return
    }
    server.close(() => resolve())
  })))
}

function getPiOpenAICodexAddressPort(server: Server, requestedPort: number): number {
  const address = server.address()
  if (address && typeof address === 'object' && 'port' in address && typeof address.port === 'number') {
    return address.port
  }
  return requestedPort
}

function createPiOpenAICodexCallbackBinding(
  successes: readonly PiOpenAICodexCallbackBindSuccess[],
  usedFallbackPort: boolean,
  bindFailures: readonly PiOpenAICodexCallbackBindFailure[],
): PiOpenAICodexCallbackBinding {
  const port = successes[0]?.port
  if (!port) {
    throw new Error('No OpenAI Codex callback server was bound.')
  }
  return {
    port,
    redirectUri: createPiOpenAICodexRedirectUri(port),
    servers: successes.map((success) => success.server),
    boundHosts: successes.map((success) => success.host),
    usedFallbackPort,
    bindFailures: [...bindFailures],
  }
}

let piOpenAICodexCallbackListenForTesting: PiOpenAICodexCallbackListenFunction | null = null

function listenPiOpenAICodexCallbackServerDefault(
  createCallbackServer: (host: string) => Server,
  host: string,
  port: number,
): Promise<PiOpenAICodexCallbackBindSuccess | PiOpenAICodexCallbackBindFailure> {
  return new Promise((resolve) => {
    const server = createCallbackServer(host)
    const onError = (error: Error) => {
      resolve({
        host,
        port,
        code: isNodeError(error) ? error.code : undefined,
        error: error.message,
      })
    }
    server.once('error', onError)
    server.listen(port, host, () => {
      server.off('error', onError)
      const actualPort = getPiOpenAICodexAddressPort(server, port)
      piOpenAICodexLog('callback server listening', {
        host,
        port: actualPort,
        requestedPort: port,
      })
      resolve({ host, port: actualPort, server })
    })
  })
}

function listenPiOpenAICodexCallbackServer(
  createCallbackServer: (host: string) => Server,
  host: string,
  port: number,
): Promise<PiOpenAICodexCallbackBindSuccess | PiOpenAICodexCallbackBindFailure> {
  return piOpenAICodexCallbackListenForTesting
    ? piOpenAICodexCallbackListenForTesting(createCallbackServer, host, port)
    : listenPiOpenAICodexCallbackServerDefault(createCallbackServer, host, port)
}

function isPiOpenAICodexBindSuccess(
  result: PiOpenAICodexCallbackBindSuccess | PiOpenAICodexCallbackBindFailure,
): result is PiOpenAICodexCallbackBindSuccess {
  return 'server' in result
}

async function bindPiOpenAICodexPreferredCallback(
  createCallbackServer: (host: string) => Server,
  hosts: readonly string[],
  preferredPort: number,
): Promise<{
  binding: PiOpenAICodexCallbackBinding | null
  failures: PiOpenAICodexCallbackBindFailure[]
}> {
  piOpenAICodexLog('preferred callback port bind starting', {
    port: preferredPort,
    hosts: [...hosts],
  })
  const results = await Promise.all(
    hosts.map((host) => listenPiOpenAICodexCallbackServer(createCallbackServer, host, preferredPort)),
  )
  const successes = results.filter(isPiOpenAICodexBindSuccess)
  const failures = results.filter((result): result is PiOpenAICodexCallbackBindFailure => !isPiOpenAICodexBindSuccess(result))

  if (successes.length > 0) {
    return {
      binding: createPiOpenAICodexCallbackBinding(successes, false, failures),
      failures,
    }
  }

  return { binding: null, failures }
}

async function bindPiOpenAICodexDynamicCallback(
  createCallbackServer: (host: string) => Server,
  hosts: readonly string[],
  attempts: number,
  existingFailures: readonly PiOpenAICodexCallbackBindFailure[],
): Promise<{
  binding: PiOpenAICodexCallbackBinding | null
  failures: PiOpenAICodexCallbackBindFailure[]
}> {
  const failures = [...existingFailures]
  const [firstHost, ...remainingHosts] = hosts
  if (!firstHost) {
    return {
      binding: null,
      failures: [
        ...failures,
        {
          host: 'none',
          port: 0,
          error: 'No loopback callback hosts were configured.',
        },
      ],
    }
  }

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    piOpenAICodexLog('dynamic callback port bind starting', {
      attempt,
      attempts,
      hosts: [...hosts],
    })
    const firstResult = await listenPiOpenAICodexCallbackServer(createCallbackServer, firstHost, 0)
    if (!isPiOpenAICodexBindSuccess(firstResult)) {
      failures.push(firstResult)
      continue
    }

    const successes: PiOpenAICodexCallbackBindSuccess[] = [firstResult]
    const port = firstResult.port
    for (const host of remainingHosts) {
      const result = await listenPiOpenAICodexCallbackServer(createCallbackServer, host, port)
      if (isPiOpenAICodexBindSuccess(result)) {
        successes.push(result)
        continue
      }
      failures.push(result)
      await closePiOpenAICodexServers(successes.map((success) => success.server))
      break
    }

    if (successes.length === hosts.length) {
      return {
        binding: createPiOpenAICodexCallbackBinding(successes, true, failures),
        failures,
      }
    }
  }

  return { binding: null, failures }
}

async function startPiOpenAICodexLocalServer(
  state: string,
  options: PiOpenAICodexLocalServerOptions = {},
): Promise<PiOpenAICodexLocalServer> {
  const preferredPort = options.preferredPort ?? PI_OPENAI_CODEX_PREFERRED_CALLBACK_PORT
  const dynamicPortAttempts = options.dynamicPortAttempts ?? PI_OPENAI_CODEX_DYNAMIC_PORT_ATTEMPTS
  const hosts = options.hosts?.length ? [...options.hosts] : [...PI_OPENAI_CODEX_CALLBACK_HOSTS]
  let settleWait: ((value: PiOpenAICodexCallbackResult | null) => void) | undefined
  const waitForCallbackPromise = new Promise<PiOpenAICodexCallbackResult | null>((resolve) => {
    let settled = false
    settleWait = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
  })

  const createCallbackServer = (host: string) => createServer((request, response) => {
    try {
      const url = new URL(request.url || '', 'http://localhost')
      const queryKeys = Array.from(new Set(url.searchParams.keys())).sort()
      piOpenAICodexLog('callback request received', {
        host,
        method: request.method ?? 'UNKNOWN',
        pathname: url.pathname,
        queryKeys,
        remoteAddress: request.socket.remoteAddress ?? null,
      })
      if (url.pathname === '/auth/callback') {
        if (url.searchParams.get('state') !== state) {
          piOpenAICodexWarn('callback rejected state mismatch', { host, pathname: url.pathname })
          sendPiOpenAICodexCallbackResponse(response, 400, piOpenAICodexErrorHtml('State mismatch. Return to Sol and try connecting again.'))
          return
        }
        const code = url.searchParams.get('code')
        if (!code) {
          piOpenAICodexWarn('callback rejected missing authorization code', { host, pathname: url.pathname })
          sendPiOpenAICodexCallbackResponse(response, 400, piOpenAICodexErrorHtml('Missing authorization code. Return to Sol and try connecting again.'))
          return
        }
        piOpenAICodexLog('authorization-code callback accepted', {
          host,
          codeLength: code.length,
        })
        sendPiOpenAICodexCallbackResponse(response, 200, PI_OPENAI_CODEX_SUCCESS_HTML)
        settleWait?.({ type: 'code', code })
        return
      }

      if (url.pathname === '/success') {
        const idToken = url.searchParams.get('id_token')
        if (!idToken) {
          piOpenAICodexWarn('success callback rejected missing id token', { host, pathname: url.pathname })
          sendPiOpenAICodexCallbackResponse(response, 400, piOpenAICodexErrorHtml('Missing Codex token. Return to Sol and try connecting again.'))
          return
        }
        piOpenAICodexLog('id-token success callback accepted', {
          host,
          tokenLength: idToken.length,
        })
        sendPiOpenAICodexCallbackResponse(response, 200, PI_OPENAI_CODEX_SUCCESS_HTML)
        settleWait?.({ type: 'id_token', idToken })
        return
      }

      piOpenAICodexWarn('callback route not found', { host, pathname: url.pathname })
      sendPiOpenAICodexCallbackResponse(response, 404, piOpenAICodexErrorHtml('Callback route not found. Return to Sol and try connecting again.'))
    } catch (error) {
      piOpenAICodexWarn('callback request failed', { host, error: piOpenAICodexErrorMessage(error) })
      sendPiOpenAICodexCallbackResponse(response, 500, piOpenAICodexErrorHtml('Internal error while processing the Codex callback.'))
    }
  })

  const preferred = await bindPiOpenAICodexPreferredCallback(createCallbackServer, hosts, preferredPort)
  let binding = preferred.binding
  let bindFailures = preferred.failures

  if (!binding) {
    piOpenAICodexWarn('preferred callback port unavailable; trying dynamic callback port', {
      preferredPort,
      hosts,
      fallbackToEphemeral: true,
      bindFailures: formatPiOpenAICodexBindFailures(bindFailures),
    })
    const dynamic = await bindPiOpenAICodexDynamicCallback(
      createCallbackServer,
      hosts,
      dynamicPortAttempts,
      bindFailures,
    )
    binding = dynamic.binding
    bindFailures = dynamic.failures
  }

  if (!binding) {
    piOpenAICodexWarn('callback server failed to bind on every localhost host', {
      preferredPort,
      hosts,
      bindFailures: formatPiOpenAICodexBindFailures(bindFailures),
    })
    settleWait?.(null)
    throw new Error(
      `Sol could not start the ${PI_OPENAI_CODEX_PROVIDER_NAME} OAuth callback server on a dual-loopback localhost port. Try again after closing the app using the callback port, or check Sol logs for the bind failure.`,
    )
  }

  piOpenAICodexLog('callback server binding selected', {
    port: binding.port,
    redirectUri: binding.redirectUri,
    boundHosts: binding.boundHosts,
    fallbackToEphemeral: binding.usedFallbackPort,
    bindFailures: formatPiOpenAICodexBindFailures(binding.bindFailures),
  })

  return {
    port: binding.port,
    redirectUri: binding.redirectUri,
    boundHosts: binding.boundHosts,
    usedFallbackPort: binding.usedFallbackPort,
    bindFailures: binding.bindFailures,
    close: () => {
      for (const server of binding.servers) {
        server.close()
      }
      piOpenAICodexLog('callback server closed', {
        hosts: binding.boundHosts,
        port: binding.port,
      })
    },
    cancelWait: () => {
      piOpenAICodexLog('callback wait cancelled')
      settleWait?.(null)
    },
    waitForCallback: () => waitForCallbackPromise,
  }
}

async function exchangePiOpenAICodexAuthorizationCode(
  code: string,
  verifier: string,
  redirectUri: string,
  options: { usedFallbackPort?: boolean } = {},
): Promise<OAuthCredentials> {
  piOpenAICodexLog('token exchange starting')
  const response = await fetch(PI_OPENAI_CODEX_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: PI_OPENAI_CODEX_CLIENT_ID,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    }),
  })
  piOpenAICodexLog('token exchange response received', {
    ok: response.ok,
    status: response.status,
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    piOpenAICodexWarn('token exchange failed', {
      status: response.status,
    })
    if (options.usedFallbackPort && /redirect[_\s-]?uri|redirect/i.test(text)) {
      throw new Error(
        `OpenAI Codex rejected the dynamic localhost redirect URI (${response.status}). Sol used a dynamic callback port because localhost:${PI_OPENAI_CODEX_PREFERRED_CALLBACK_PORT} was unavailable on both loopback hosts. The OAuth client must allow the dynamic localhost redirect URI, or the preferred port must be freed manually.`,
      )
    }
    throw new Error(`OpenAI Codex token exchange failed (${response.status}): ${response.statusText || 'Unexpected response'}`)
  }

  const json = await response.json() as {
    access_token?: unknown
    refresh_token?: unknown
    expires_in?: unknown
  }
  if (
    typeof json.access_token !== 'string' ||
    typeof json.refresh_token !== 'string' ||
    typeof json.expires_in !== 'number'
  ) {
    throw new Error('OpenAI Codex token exchange response was missing required fields.')
  }

  const accountId = getPiOpenAICodexAccountId(json.access_token)
  if (!accountId) {
    throw new Error('Failed to extract accountId from OpenAI Codex token.')
  }

  return {
    access: json.access_token,
    refresh: json.refresh_token,
    expires: Date.now() + json.expires_in * 1000,
    accountId,
  }
}

async function refreshPiOpenAICodexCredentials(refreshToken: string): Promise<OAuthCredentials> {
  piOpenAICodexLog('token refresh starting')
  const response = await fetch(PI_OPENAI_CODEX_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: PI_OPENAI_CODEX_CLIENT_ID,
      refresh_token: refreshToken,
    }),
  })
  piOpenAICodexLog('token refresh response received', {
    ok: response.ok,
    status: response.status,
  })
  if (!response.ok) {
    piOpenAICodexWarn('token refresh failed', {
      status: response.status,
    })
    throw new Error(`OpenAI Codex token refresh failed (${response.status}): ${response.statusText || 'Unexpected response'}`)
  }

  const json = await response.json() as {
    access_token?: unknown
    refresh_token?: unknown
    expires_in?: unknown
  }
  if (
    typeof json.access_token !== 'string' ||
    typeof json.refresh_token !== 'string' ||
    typeof json.expires_in !== 'number'
  ) {
    throw new Error('OpenAI Codex token refresh response was missing required fields.')
  }

  const accountId = getPiOpenAICodexAccountId(json.access_token)
  if (!accountId) {
    throw new Error('Failed to extract accountId from refreshed OpenAI Codex token.')
  }

  return {
    access: json.access_token,
    refresh: json.refresh_token,
    expires: Date.now() + json.expires_in * 1000,
    accountId,
  }
}

export async function readPiAuthFile(authPath = getPiAuthPath()): Promise<PiAuthData> {
  let raw: string
  try {
    raw = await readFile(authPath, 'utf8')
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return {}
    throw error
  }

  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as PiAuthData
  } catch (error) {
    throw new Error(`Could not parse Pi auth file at ${authPath}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function writePiAuthFile(auth: PiAuthData, authPath = getPiAuthPath()): Promise<void> {
  await mkdir(path.dirname(authPath), { recursive: true, mode: 0o700 })
  await writeFile(authPath, `${JSON.stringify(auth, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  try {
    await chmod(authPath, 0o600)
  } catch {
    // Permissions are best-effort on non-POSIX filesystems.
  }
}

export function isPiOAuthCredential(value: PiAuthCredential | undefined): value is PiOAuthCredential {
  return value?.type === 'oauth' &&
    typeof value.access === 'string' &&
    value.access.length > 0 &&
    typeof value.refresh === 'string' &&
    value.refresh.length > 0
}

export function isPiConfiguredCredential(value: PiAuthCredential | undefined): value is PiAuthCredential {
  if (isPiOAuthCredential(value)) return true
  return value?.type === 'api_key' &&
    typeof value.key === 'string' &&
    value.key.trim().length > 0
}

export async function hasPiOpenAICodexAuth(authPath = getPiAuthPath()): Promise<boolean> {
  return hasPiProviderAuth(PI_OPENAI_CODEX_PROVIDER_ID, authPath)
}

export async function hasPiOAuthProviderAuth(
  providerId: PiInferenceProviderId,
  authPath = getPiAuthPath(),
): Promise<boolean> {
  const auth = await readPiAuthFile(authPath)
  return isPiOAuthCredential(auth[providerId])
}

export async function hasPiProviderAuth(
  providerId: PiInferenceProviderId,
  authPath = getPiAuthPath(),
): Promise<boolean> {
  const auth = await readPiAuthFile(authPath)
  if (isPiConfiguredCredential(auth[providerId])) return true
  if (providerId === PI_OPENAI_API_PROVIDER_ID) return hasRuntimeApiKey('OPENAI_API_KEY')
  if (providerId === PI_AZURE_OPENAI_PROVIDER_ID) return hasRuntimeApiKey('AZURE_OPENAI_API_KEY')
  return false
}

function hasProcessEnvValue(name: string): boolean {
  return typeof process.env[name] === 'string' && process.env[name]!.trim().length > 0
}

async function launchctlGetenv(name: string): Promise<string> {
  const { execFile } = await import('node:child_process')
  return new Promise((resolve) => {
    execFile('launchctl', ['getenv', name], { encoding: 'utf8' }, (_error, stdout) => {
      resolve(stdout.trim())
    })
  })
}

async function hasRuntimeApiKey(name: string): Promise<boolean> {
  if (hasProcessEnvValue(name)) return true
  return (await launchctlGetenv(name)).length > 0
}

export async function savePiOAuthProviderAuth(
  providerId: PiInferenceProviderId,
  credentials: OAuthCredentials,
  authPath = getPiAuthPath(),
): Promise<void> {
  if (providerId === PI_OPENAI_CODEX_PROVIDER_ID) {
    piOpenAICodexLog('auth file save starting', {
      authPath,
      hasAccessToken: Boolean(credentials.access),
      hasRefreshToken: Boolean(credentials.refresh),
      hasAccountId: Boolean(credentials.accountId),
      expiresInMs: credentials.expires - Date.now(),
    })
  }
  const auth = await readPiAuthFile(authPath)
  auth[providerId] = {
    type: 'oauth',
    ...credentials,
  }
  await writePiAuthFile(auth, authPath)
  if (providerId === PI_OPENAI_CODEX_PROVIDER_ID) {
    piOpenAICodexLog('auth file save finished', {
      authPath,
      providerCount: Object.keys(auth).length,
      providerId,
    })
  }
}

export async function savePiOpenAICodexAuth(
  credentials: OAuthCredentials,
  authPath = getPiAuthPath(),
): Promise<void> {
  await savePiOAuthProviderAuth(PI_OPENAI_CODEX_PROVIDER_ID, credentials, authPath)
}

export async function refreshPiOAuthProviderAuth(
  providerId: PiInferenceProviderId,
  authPath = getPiAuthPath(),
): Promise<boolean> {
  if (providerId !== PI_OPENAI_CODEX_PROVIDER_ID) return false

  const auth = await readPiAuthFile(authPath)
  const credential = auth[providerId]
  if (!isPiOAuthCredential(credential)) {
    piOpenAICodexWarn('token refresh skipped because no oauth credential is stored', { providerId })
    return false
  }

  const refreshed = await refreshPiOpenAICodexCredentials(credential.refresh)
  await savePiOAuthProviderAuth(providerId, refreshed, authPath)
  piOpenAICodexLog('token refresh saved', {
    providerId,
    hasAccessToken: Boolean(refreshed.access),
    hasRefreshToken: Boolean(refreshed.refresh),
    hasAccountId: Boolean(refreshed.accountId),
    expiresInMs: refreshed.expires - Date.now(),
  })
  return true
}

export async function clearPiOAuthProviderAuth(
  providerId: PiInferenceProviderId,
  authPath = getPiAuthPath(),
): Promise<void> {
  const auth = await readPiAuthFile(authPath)
  delete auth[providerId]
  await writePiAuthFile(auth, authPath)
}

export async function clearPiOpenAICodexAuth(authPath = getPiAuthPath()): Promise<void> {
  await clearPiOAuthProviderAuth(PI_OPENAI_CODEX_PROVIDER_ID, authPath)
}

function promptNotSupported(prompt: OAuthPrompt): Promise<string> {
  if (prompt.allowEmpty) return Promise.resolve('')

  return Promise.reject(new Error(
    `${prompt.message} Sol could not finish the browser callback automatically. Try connecting the inference provider again and complete the browser login window.`,
  ))
}

export async function loginToPiOpenAICodex(options: PiOpenAICodexLoginOptions): Promise<void> {
  const state = createPiOpenAICodexState()
  const server = await startPiOpenAICodexLocalServer(state, options.callbackServerOptions)
  const { verifier, url } = await createPiOpenAICodexAuthorizationFlow(state, server.redirectUri)
  piOpenAICodexLog('login flow created', {
    callbackHosts: server.boundHosts,
    callbackPort: server.port,
    redirectUri: server.redirectUri,
    fallbackToEphemeral: server.usedFallbackPort,
    ...describePiOpenAICodexUrl(url),
  })
  let openError: Error | undefined
  let openSettled = false
  let manualResult: PiOpenAICodexCallbackResult | null = null
  let manualError: Error | undefined
  let stopManualWaiter: (() => void) | undefined

  piOpenAICodexLog('opening external browser', describePiOpenAICodexUrl(url))
  void options.openExternal(url)
    .then(() => {
      openSettled = true
      piOpenAICodexLog('external browser open call completed')
    })
    .catch((error) => {
      openSettled = true
      openError = error instanceof Error ? error : new Error(String(error))
      piOpenAICodexWarn('opening external browser failed', { error: openError.message })
    })
  setTimeout(() => {
    if (!openSettled) {
      piOpenAICodexWarn('external browser open call still pending', { seconds: 3 })
    }
  }, 3_000).unref()

  options.onAuth?.({
    url,
    instructions: 'A browser tab should open. If it opens in the background, switch to the "Sign into Codex" tab and complete login.',
  })

  const manualPromise = new Promise<void>((resolve, reject) => {
    const timeoutMs = options.timeoutMs ?? PI_OAUTH_TIMEOUT_MS
    const startedAt = Date.now()
    let settled = false
    let timeout: NodeJS.Timeout
    const finish = (settle: () => void) => {
      if (settled) return
      settled = true
      clearInterval(interval)
      clearTimeout(timeout)
      settle()
    }
    const interval = setInterval(() => {
      const currentOpenError = openError
      if (currentOpenError) {
        piOpenAICodexWarn('manual waiter saw browser open error', { error: currentOpenError.message })
        finish(() => {
          reject(new Error(`Could not open ${PI_OPENAI_CODEX_PROVIDER_NAME} OAuth URL: ${currentOpenError.message}`))
        })
      }
    }, 250)
    timeout = setTimeout(() => {
      const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000))
      piOpenAICodexWarn('manual waiter timed out', { seconds })
      finish(() => {
        const dynamicRedirectHint = server.usedFallbackPort
          ? ` Sol used a dynamic callback port because localhost:${PI_OPENAI_CODEX_PREFERRED_CALLBACK_PORT} was unavailable on both loopback hosts; if the browser showed an invalid redirect URI error, the OAuth client must allow dynamic localhost redirects.`
          : ''
        reject(new Error(`Timed out after ${seconds}s waiting for ${PI_OPENAI_CODEX_PROVIDER_NAME} OAuth to finish in the browser.${dynamicRedirectHint}`))
      })
    }, timeoutMs)
    stopManualWaiter = () => {
      piOpenAICodexLog('manual waiter stopped')
      finish(resolve)
    }
  })
    .then(async () => {
      const input = await (options.onPrompt ?? promptNotSupported)({
        message: 'Paste the authorization code or full redirect URL:',
        allowEmpty: true,
      })
      manualResult = parsePiOpenAICodexAuthorizationInput(input, state)
      piOpenAICodexLog('manual prompt returned', {
        hasInput: input.trim().length > 0,
        resultType: manualResult?.type ?? null,
      })
      if (manualResult) server.cancelWait()
    })
    .catch((error) => {
      manualError = error instanceof Error ? error : new Error(String(error))
      piOpenAICodexWarn('manual waiter failed', { error: manualError.message })
      server.cancelWait()
    })

  try {
    piOpenAICodexLog('waiting for callback')
    const callbackResult = await server.waitForCallback()
    piOpenAICodexLog('callback wait completed', { resultType: callbackResult?.type ?? null })
    stopManualWaiter?.()
    await manualPromise
    if (manualError) throw manualError

    const result = callbackResult ?? manualResult
    if (!result) {
      throw new Error('Missing OpenAI Codex authorization callback.')
    }

    const credentials = result.type === 'code'
      ? await exchangePiOpenAICodexAuthorizationCode(result.code, verifier, server.redirectUri, {
        usedFallbackPort: server.usedFallbackPort,
      })
      : createPiOpenAICodexCredentialsFromIdToken(result.idToken)
    piOpenAICodexLog('credentials created from callback', {
      resultType: result.type,
      hasAccessToken: Boolean(credentials.access),
      hasRefreshToken: Boolean(credentials.refresh),
      hasAccountId: Boolean(credentials.accountId),
      expiresInMs: credentials.expires - Date.now(),
    })
    await savePiOpenAICodexAuth(credentials, options.authPath)
  } finally {
    stopManualWaiter?.()
    server.close()
  }
}

export const __piOpenAICodexAuthTest = {
  createPiOpenAICodexAuthorizationFlow,
  createPiOpenAICodexRedirectUri,
  setCallbackListenForTesting: (override: PiOpenAICodexCallbackListenFunction | null): void => {
    piOpenAICodexCallbackListenForTesting = override
  },
  startPiOpenAICodexLocalServer,
}

export async function loginToPiOAuthProvider(
  providerId: PiInferenceProviderId,
  options: PiOAuthProviderLoginOptions,
): Promise<void> {
  if (providerId === PI_OPENAI_CODEX_PROVIDER_ID) {
    await loginToPiOpenAICodex(options)
    return
  }

  const provider = getOAuthProvider(providerId)
  const providerLabel = getPiInferenceProviderDefinition(providerId).label
  if (!provider) {
    throw new Error(`The bundled inference runtime does not expose the ${providerLabel} OAuth provider in this build.`)
  }

  let authUrl: string | undefined
  let openError: Error | undefined
  let stopManualWaiter: (() => void) | undefined

  const credentials = await provider.login({
    onAuth: (info) => {
      authUrl = info.url
      void options.openExternal(info.url).catch((error) => {
        openError = error instanceof Error ? error : new Error(String(error))
      })
      options.onAuth?.(info)
    },
    onPrompt: options.onPrompt ?? promptNotSupported,
    onProgress: options.onProgress,
    onManualCodeInput: () => new Promise<string>((resolve, reject) => {
      const timeoutMs = options.timeoutMs ?? PI_OAUTH_TIMEOUT_MS
      const startedAt = Date.now()
      let settled = false
      let timeout: NodeJS.Timeout
      const finish = (settle: () => void) => {
        if (settled) return
        settled = true
        clearInterval(interval)
        clearTimeout(timeout)
        settle()
      }
      const interval = setInterval(() => {
        const currentOpenError = openError
        if (currentOpenError) {
          finish(() => {
            reject(new Error(`Could not open ${providerLabel} OAuth URL${authUrl ? ` (${authUrl})` : ''}: ${currentOpenError.message}`))
          })
        }
      }, 250)
      timeout = setTimeout(() => {
        const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000))
        finish(() => {
          reject(new Error(`Timed out after ${seconds}s waiting for ${providerLabel} OAuth to finish in the browser.`))
        })
      }, timeoutMs)
      stopManualWaiter = () => finish(() => resolve(''))
    }),
  }).finally(() => {
    stopManualWaiter?.()
  })

  await savePiOAuthProviderAuth(providerId, credentials, options.authPath)
}
