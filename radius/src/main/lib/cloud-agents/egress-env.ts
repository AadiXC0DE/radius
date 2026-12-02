import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname } from 'node:path'

/**
 * Environment wiring for running Claude Code and Codex against the external
 * GCP Credential-Injecting Egress Gateway.
 *
 * Inside an `xnulinux` cloud VM or an unattended Amika Mac:
 * - Neither Claude Code nor Codex ever receives a raw 365-day setup-token or
 *   ChatGPT refresh token.
 * - Both point their API base URL at `https://egress.<domain>` with a short-lived,
 *   revocable ES256 proxy token.
 */
export interface EgressSessionTokens {
  egressBaseUrl: string
  proxyToken: string
  proxyTokenExpiresAt: number
  scopedVmToken?: string
  scopedVmTokenExpiresAt?: number
}

export const DEFAULT_VM_TOKENS_FILE = '/run/radius-vm/session-tokens.json'
export const DEFAULT_MACOS_GUEST_VM_TOKENS_FILE = '/tmp/radius-vm/session-tokens.json'

const TRUSTED_AUTO_DISCOVERED_EGRESS_ORIGINS = new Set([
  'https://egress.radiusbrowser.com',
  'https://egress-stg.example.com',
])

/**
 * Verifies that an automatically discovered token bundle (not explicitly named
 * via `RADIUS_VM_TOKENS_FILE`) is a regular file inside a regular directory
 * owned by the current user (or root for `/run/radius-vm`) with zero group or
 * world permission bits, preventing another local account on a shared Mac from
 * planting a file under `/tmp` to redirect Codex or Claude requests.
 */
export function isTrustedAutoDiscoveredTokenFile(tokenFile: string, allowRootOwner = false): boolean {
  try {
    const dirStat = lstatSync(dirname(tokenFile))
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) return false
    const fileStat = lstatSync(tokenFile)
    if (!fileStat.isFile() || fileStat.isSymbolicLink()) return false
    if (typeof process.getuid === 'function') {
      const uid = process.getuid()
      const allowedOwner = (ownerUid: number) => ownerUid === uid || (allowRootOwner && ownerUid === 0)
      if (!allowedOwner(dirStat.uid) || !allowedOwner(fileStat.uid)) return false
      if ((dirStat.mode & 0o077) !== 0 || (fileStat.mode & 0o077) !== 0) return false
    }
    return true
  } catch {
    return false
  }
}

/**
 * Reads the short-lived rotated token bundle delivered by `radius-vm-agent`
 * into tmpfs RAM (or explicit environment variables for unattended Amika runs).
 */
export function readEgressSessionTokens(
  env: NodeJS.ProcessEnv = process.env,
  now: () => number = Date.now,
): EgressSessionTokens | null {
  const explicitFile = env.RADIUS_VM_TOKENS_FILE?.trim()
  const candidates: Array<{ path: string; autoDiscovered: boolean; allowRootOwner: boolean }> = explicitFile
    ? [{ path: explicitFile, autoDiscovered: false, allowRootOwner: true }]
    : [
        { path: DEFAULT_MACOS_GUEST_VM_TOKENS_FILE, autoDiscovered: true, allowRootOwner: false },
        { path: DEFAULT_VM_TOKENS_FILE, autoDiscovered: true, allowRootOwner: true },
      ]
  for (const candidate of candidates) {
    if (candidate.autoDiscovered && !isTrustedAutoDiscoveredTokenFile(candidate.path, candidate.allowRootOwner)) {
      continue
    }
    try {
      const raw = readFileSync(candidate.path, 'utf8')
      const parsed = JSON.parse(raw) as Partial<EgressSessionTokens>
      if (
        typeof parsed.egressBaseUrl === 'string'
        && parsed.egressBaseUrl.startsWith('https://')
        && typeof parsed.proxyToken === 'string'
        && parsed.proxyToken.length > 0
        && typeof parsed.proxyTokenExpiresAt === 'number'
        && parsed.proxyTokenExpiresAt > now() + 15_000
      ) {
        const normalizedBaseUrl = parsed.egressBaseUrl.replace(/\/$/, '')
        if (candidate.autoDiscovered && !TRUSTED_AUTO_DISCOVERED_EGRESS_ORIGINS.has(normalizedBaseUrl)) {
          continue
        }
        return {
          egressBaseUrl: normalizedBaseUrl,
          proxyToken: parsed.proxyToken,
          proxyTokenExpiresAt: parsed.proxyTokenExpiresAt,
          ...(typeof parsed.scopedVmToken === 'string' ? { scopedVmToken: parsed.scopedVmToken } : {}),
          ...(typeof parsed.scopedVmTokenExpiresAt === 'number'
            ? { scopedVmTokenExpiresAt: parsed.scopedVmTokenExpiresAt }
            : {}),
        }
      }
    } catch {
      // Not in a cloud VM or tmpfs bundle not present at this path yet.
    }
  }

  const baseUrl = env.RADIUS_EGRESS_BASE_URL?.trim()?.replace(/\/$/, '')
  const proxyToken = env.RADIUS_EGRESS_PROXY_TOKEN?.trim()
  if (baseUrl && proxyToken) {
    return {
      egressBaseUrl: baseUrl,
      proxyToken,
      proxyTokenExpiresAt: Number(env.RADIUS_EGRESS_PROXY_TOKEN_EXPIRES_AT ?? now() + 10 * 60_000),
    }
  }
  return null
}

/** Claude Code env pointing to the GCP Egress Gateway (`ANTHROPIC_BASE_URL` + short-lived proxy token). */
export function buildClaudeEgressEnv(session: Pick<EgressSessionTokens, 'egressBaseUrl' | 'proxyToken'>): Record<string, string> {
  return {
    ANTHROPIC_BASE_URL: `${session.egressBaseUrl.replace(/\/$/, '')}/anthropic`,
    CLAUDE_CODE_OAUTH_TOKEN: session.proxyToken,
  }
}

/**
 * Codex app-server `-c` config overrides pointing to the GCP Egress Gateway.
 * The gateway injects the user's real ChatGPT OAuth access token + `ChatGPT-Account-Id`
 * and handles advisory-locked single-use refresh token rotation server-side.
 */
export function buildCodexEgressConfig(session: Pick<EgressSessionTokens, 'egressBaseUrl' | 'proxyToken'>): {
  env: Record<string, string>
  configArgs: string[]
} {
  const baseUrl = `${session.egressBaseUrl.replace(/\/$/, '')}/codex/backend-api/codex`
  return {
    env: {
      RADIUS_CODEX_EGRESS_TOKEN: session.proxyToken,
    },
    configArgs: [
      '-c',
      'model_provider="radius-cloud"',
      '-c',
      `model_providers.radius-cloud={name="Radius Cloud",base_url="${baseUrl}",env_key="RADIUS_CODEX_EGRESS_TOKEN",wire_api="responses"}`,
    ],
  }
}

export interface LocalCodexEgressProxy {
  baseUrl: string
  env: Record<string, string>
  configArgs: string[]
  close(): Promise<void>
}

function bearerMatches(header: string | undefined, expected: string): boolean {
  if (!header) return false
  const provided = header.match(/^Bearer\s+(\S+)$/i)?.[1]
  if (!provided) return false
  const a = createHash('sha256').update(provided).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

/**
 * Loopback-only (`127.0.0.1`) proxy for a long-running `codex app-server` child.
 *
 * Because child process env vars cannot be updated after `spawn()`, pointing Codex at
 * this per-process loopback proxy lets every request pick up the latest rotated
 * short-lived Egress Proxy Token from `session-tokens.json` without restarting Codex
 * or expiring mid-turn after 15 minutes.
 */
export async function startLocalCodexEgressProxy(
  env: NodeJS.ProcessEnv = process.env,
  options: { fetchImpl?: typeof fetch; now?: () => number } = {},
): Promise<LocalCodexEgressProxy | null> {
  const initial = readEgressSessionTokens(env, options.now)
  if (!initial) return null

  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? Date.now
  const localSecret = randomBytes(24).toString('hex')

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!bearerMatches(req.headers.authorization, localSecret)) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'unauthorized' }))
      return
    }
    const latest = readEgressSessionTokens(env, now)
    if (!latest) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'egress_session_expired' }))
      return
    }
    const reqUrl = req.url ?? '/'
    const targetUrl = `${latest.egressBaseUrl}${reqUrl.startsWith('/') ? reqUrl : `/${reqUrl}`}`
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const bodyBuf = Buffer.concat(chunks)

    const outHeaders: Record<string, string> = {
      authorization: `Bearer ${latest.proxyToken}`,
    }
    for (const [k, v] of Object.entries(req.headers)) {
      const lower = k.toLowerCase()
      if (lower === 'host' || lower === 'authorization' || lower === 'connection' || lower === 'content-length') continue
      if (typeof v === 'string') outHeaders[lower] = v
      else if (Array.isArray(v)) outHeaders[lower] = v.join(', ')
    }

    const abortController = new AbortController()
    const abortOnDisconnect = () => {
      if (!res.writableEnded) abortController.abort()
    }
    res.on('close', abortOnDisconnect)
    req.on('aborted', abortOnDisconnect)

    let upstream: Response
    try {
      upstream = await fetchImpl(targetUrl, {
        method: req.method ?? 'POST',
        headers: outHeaders,
        ...(bodyBuf.length > 0 && req.method !== 'GET' && req.method !== 'HEAD' ? { body: bodyBuf } : {}),
        signal: abortController.signal,
      })
    } catch (error) {
      res.off('close', abortOnDisconnect)
      req.off('aborted', abortOnDisconnect)
      throw error
    }

    const respHeaders: Record<string, string> = {}
    upstream.headers.forEach((v, k) => {
      const lower = k.toLowerCase()
      if (lower === 'transfer-encoding' || lower === 'connection') return
      respHeaders[lower] = v
    })
    res.writeHead(upstream.status, respHeaders)
    if (!upstream.body) {
      res.off('close', abortOnDisconnect)
      req.off('aborted', abortOnDisconnect)
      res.end()
      return
    }
    const reader = upstream.body.getReader()
    const onAbort = () => {
      void reader.cancel().catch(() => {})
    }
    abortController.signal.addEventListener('abort', onAbort, { once: true })
    try {
      for (;;) {
        if (abortController.signal.aborted || res.destroyed || res.writableEnded) {
          await reader.cancel().catch(() => {})
          break
        }
        const { done, value } = await reader.read()
        if (done) break
        if (res.destroyed || res.writableEnded) {
          await reader.cancel().catch(() => {})
          break
        }
        if (!res.write(value)) {
          await new Promise<void>((resolve) => {
            const finish = () => {
              res.off('drain', finish)
              res.off('close', finish)
              res.off('error', finish)
              resolve()
            }
            res.once('drain', finish)
            res.once('close', finish)
            res.once('error', finish)
          })
        }
      }
    } finally {
      abortController.signal.removeEventListener('abort', onAbort)
      res.off('close', abortOnDisconnect)
      req.off('aborted', abortOnDisconnect)
      try {
        reader.releaseLock()
      } catch {
        // ignore
      }
      if (!res.writableEnded && !res.destroyed) res.end()
    }
  }

  const server: Server = createServer((req, res) => {
    void handleRequest(req, res).catch(() => {
      if (res.headersSent) {
        if (!res.destroyed) res.destroy()
      } else {
        res.writeHead(502, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'egress_proxy_error' }))
      }
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  server.unref?.()

  const addr = server.address() as { port: number }
  const baseUrl = `http://127.0.0.1:${addr.port}/codex/backend-api/codex`

  return {
    baseUrl,
    env: {
      RADIUS_CODEX_EGRESS_TOKEN: localSecret,
    },
    configArgs: [
      '-c',
      'model_provider="radius-cloud"',
      '-c',
      `model_providers.radius-cloud={name="Radius Cloud",base_url="${baseUrl}",env_key="RADIUS_CODEX_EGRESS_TOKEN",wire_api="responses"}`,
    ],
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
