import { createPublicKey, verify as cryptoVerify, type KeyObject } from 'node:crypto'

import {
  CLOUD_VM_FORBIDDEN_CONTROL_ACTIONS,
  type CloudVmScope,
  type ScopedVmTokenClaims,
} from '@inspector/contracts/cloud-agents'
import type { BrowserShellWorkOSAuthSession } from '@shared/workos-auth/contracts'

import { readEgressSessionTokens } from '@main/lib/cloud-agents/egress-env.ts'

/**
 * Offline verifier for GCP KMS-signed Scoped VM Tokens inside `xnulinux` cloud VMs.
 *
 * Security invariants:
 * - Works cleanly in PACKAGED Radius builds inside cloud VMs without enabling
 *   `RADIUS_AUTH_BYPASS` and without ever placing a raw WorkOS token in the VM.
 * - Verifies ES256 signature against the configured GCP KMS public JWKS
 *   (`RADIUS_CLOUD_VM_JWKS_JSON`), strict `aud === 'radius-vm-runtime'`,
 *   expected `iss`, and expiry (`exp`).
 * - Enforces Tier 0 (`agent_only`), Tier 1 (`subset`), and Tier 2 (`full`)
 *   scope checks, while unconditionally rejecting all control-plane actions.
 */
export interface ScopedVmVerificationOptions {
  env?: NodeJS.ProcessEnv
  now?: () => number
}

const DEFAULT_ISSUER = 'https://cloud-agents.radiusbrowser.com'
const FORBIDDEN_ACTIONS = new Set<string>(CLOUD_VM_FORBIDDEN_CONTROL_ACTIONS)

/**
 * Pinned GCP Cloud KMS HSM ES256 public keys for Radius Cloud Macs.
 * Public keys allow Radius launched directly from the Cloud Mac's Dock or
 * Spotlight (without `RADIUS_CLOUD_VM_JWKS_JSON` in env) to cryptographically
 * verify `/tmp/radius-vm/session-tokens.json` offline with zero forgery risk.
 */
const PINNED_CLOUD_VM_VERIFIERS: ReadonlyArray<{ issuer: string; jwksJson: string }> = [
  {
    issuer: 'https://cloud-agents.radiusbrowser.com',
    jwksJson: JSON.stringify({
      keys: [
        {
          kty: 'EC',
          crv: 'P-256',
          x: 'QeBl-6GFTHzk4fBztfqssgu7fWQeFZu0xFnq7VI-mxQ',
          y: 'jTX3CGFmYiPC2X68_Q2cScg0lvdIDifCRoTTNAviXm4',
          kid: 'UEOY6G90FXW82Lbf7V18MBbQV3tX6XfnsmnIMbFH-G4',
          alg: 'ES256',
          use: 'sig',
        },
      ],
    }),
  },
  {
    issuer: 'https://cloud-agents-stg.example.com',
    jwksJson: JSON.stringify({
      keys: [
        {
          kty: 'EC',
          crv: 'P-256',
          x: '4CroCmwbkFJiq-DB9D-66u2YB4c4oekbvgea3Xd7gyc',
          y: 'E4Q4hwjtYeIjKz0sV7o3G9jROi5awN_nlwW-35Ng9Os',
          kid: 'alCQVJdAcGs--B5DqadZgH5gTKddFcVP8ObFnb2VKMo',
          alg: 'ES256',
          use: 'sig',
        },
      ],
    }),
  },
]

function parseJwks(raw: string): Map<string, KeyObject> {
  const parsed = JSON.parse(raw) as { keys?: Array<Record<string, unknown>> }
  const map = new Map<string, KeyObject>()
  for (const jwk of parsed.keys ?? []) {
    if (jwk.kty === 'EC' && jwk.crv === 'P-256' && typeof jwk.kid === 'string' && jwk.kid) {
      map.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' } as Parameters<typeof createPublicKey>[0]))
    }
  }
  return map
}

export function verifyScopedVmToken(
  token: string,
  jwksJson: string,
  expectedIssuer: string = DEFAULT_ISSUER,
  nowMs: number = Date.now(),
): ScopedVmTokenClaims {
  const parts = token.split('.')
  if (parts.length !== 3) throw new Error('Malformed Scoped VM Token')
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string]
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as { alg?: unknown; kid?: unknown }
  if (header.alg !== 'ES256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Invalid Scoped VM Token header')
  }
  const keys = parseJwks(jwksJson)
  const publicKey = keys.get(header.kid)
  if (!publicKey) throw new Error('Unknown Scoped VM Token signing key')

  const valid = cryptoVerify(
    'sha256',
    Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
    { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(sigB64, 'base64url'),
  )
  if (!valid) throw new Error('Invalid Scoped VM Token signature')

  const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Partial<ScopedVmTokenClaims>
  const nowSec = Math.floor(nowMs / 1000)
  if (claims.iss !== expectedIssuer) throw new Error('Unexpected Scoped VM Token issuer')
  if (claims.aud !== 'radius-vm-runtime') throw new Error('Unexpected Scoped VM Token audience')
  if (typeof claims.exp !== 'number' || claims.exp <= nowSec) throw new Error('Scoped VM Token expired')
  if (typeof claims.iat !== 'number' || claims.iat > nowSec + 60) throw new Error('Scoped VM Token issued in future')
  if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('Missing sub')
  if (typeof claims.vm_id !== 'string' || !/^vm_[0-9a-f]{24,32}$/.test(claims.vm_id)) {
    throw new Error('Invalid vm_id')
  }
  if (!Array.isArray(claims.scopes)) throw new Error('Missing scopes')
  if (claims.tier !== 'agent_only' && claims.tier !== 'subset' && claims.tier !== 'full') {
    throw new Error('Invalid identity tier')
  }
  return claims as ScopedVmTokenClaims
}

/**
 * Reads and verifies the current Scoped VM Token from guest tmpfs
 * (`/tmp/radius-vm/session-tokens.json` or `/run/radius-vm/session-tokens.json`)
 * or `RADIUS_CLOUD_VM_TOKEN`. Returns null when not running inside a provisioned
 * cloud VM or when the token is missing/expired/invalid.
 */
export function resolveActiveScopedVmClaims(options: ScopedVmVerificationOptions = {}): ScopedVmTokenClaims | null {
  const env = options.env ?? process.env
  const now = options.now ?? Date.now

  const fromFile = readEgressSessionTokens(env, now)?.scopedVmToken
  const rawToken = fromFile || env.RADIUS_CLOUD_VM_TOKEN?.trim()
  if (!rawToken) return null

  const explicitJwksJson = env.RADIUS_CLOUD_VM_JWKS_JSON?.trim()
  if (explicitJwksJson) {
    const expectedIssuer = env.RADIUS_CLOUD_VM_ISSUER?.trim() || DEFAULT_ISSUER
    try {
      return verifyScopedVmToken(rawToken, explicitJwksJson, expectedIssuer, now())
    } catch {
      return null
    }
  }

  const explicitIssuer = env.RADIUS_CLOUD_VM_ISSUER?.trim()
  for (const verifier of PINNED_CLOUD_VM_VERIFIERS) {
    if (explicitIssuer && verifier.issuer !== explicitIssuer) continue
    try {
      return verifyScopedVmToken(rawToken, verifier.jwksJson, verifier.issuer, now())
    } catch {
      // Try next pinned verifier.
    }
  }
  return null
}

export function hasScopedVmScope(claims: ScopedVmTokenClaims, scope: CloudVmScope): boolean {
  return claims.scopes.includes(scope)
}

export function isControlActionForbiddenInVm(action: string): boolean {
  return FORBIDDEN_ACTIONS.has(action)
}

/**
 * Builds the `BrowserShellWorkOSAuthSession` used by packaged Radius inside a
 * cloud VM so onboarding is cleanly bypassed without holding any WorkOS token.
 */
export function createScopedVmAuthSession(claims: ScopedVmTokenClaims): BrowserShellWorkOSAuthSession {
  const isAgentOnly = claims.tier === 'agent_only'
  return {
    authenticated: true,
    expiresAt: claims.exp * 1000,
    pendingEmailVerification: null,
    sessionId: `cloud-vm:${claims.vm_id}:${claims.tier}`,
    user: {
      id: isAgentOnly ? `vm:${claims.vm_id}` : claims.sub,
      email: isAgentOnly ? `${claims.vm_id}@cloud.radius.local` : `${claims.vm_id}@cloud.radius.local`,
      emailVerified: true,
      firstName: isAgentOnly ? 'Cloud' : 'Radius',
      lastName: isAgentOnly ? 'Agent' : `VM (${claims.tier})`,
    },
  }
}
