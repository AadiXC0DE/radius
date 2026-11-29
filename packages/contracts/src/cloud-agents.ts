/**
 * Unified wire contracts for Radius Cloud Agents:
 * - GCP Credential Control Plane (Claude setup-token + Codex OAuth with server-owned refresh)
 * - External Credential-Injecting Egress Gateway (short-lived revocable proxy tokens)
 * - Device & Unattended Amika Machine Proof-of-Possession (asymmetric JWK, no static rmk_ secrets)
 * - Multi-VM Cloud macOS (xnulinux) lifecycle + Scoped VM Tokens (Tier 0/1/2)
 * - Option B Cloud Relay + WebRTC signaling protocol
 *
 * Security invariants enforced by these contracts:
 * 1. No response ever returns a raw provider credential (Claude setup-token or Codex refresh token).
 * 2. Cloud VMs never receive raw WorkOS tokens — only KMS-signed Scoped VM Tokens.
 * 3. Control-plane actions are strictly forbidden for all Scoped VM Tokens regardless of tier.
 */

export const CLOUD_AGENTS_API_VERSION = 1

export type CloudAgentProvider = 'claude' | 'codex'
export const CLOUD_AGENT_PROVIDERS: readonly CloudAgentProvider[] = ['claude', 'codex']

export type CloudAgentCredentialKind = 'claude_setup_token' | 'codex_oauth'

export type CloudVmIdentityTier = 'agent_only' | 'subset' | 'full'
export const CLOUD_VM_IDENTITY_TIERS: readonly CloudVmIdentityTier[] = ['agent_only', 'subset', 'full']

export type CloudVmState = 'creating' | 'creating_failed' | 'starting' | 'running' | 'stopping' | 'stopped' | 'deleting' | 'pruned'

/** Capabilities that may be granted to an in-VM Radius Scoped VM Token. */
export type CloudVmScope =
  | 'vm:onboarding_bypass'
  | 'egress:claude'
  | 'egress:codex'
  | 'relay:session'
  | 'identity:subset_read'
  | 'identity:full_data'

/** Control-plane actions that are ALWAYS forbidden for any Scoped VM Token. */
export const CLOUD_VM_FORBIDDEN_CONTROL_ACTIONS = [
  'register-device-key',
  'revoke-device-key',
  'put-credential',
  'delete-credential',
  'enroll-machine',
  'revoke-machine',
  'create-vm',
  'delete-vm',
  'update-vm-tier',
] as const

export const CLOUD_AGENTS_DEFAULT_MAX_VMS_PER_ACCOUNT = 5
export const CLOUD_AGENTS_DEFAULT_MAX_MACHINES_PER_ACCOUNT = 32
export const CLOUD_AGENTS_MAX_CLAUDE_LIFETIME_MS = 400 * 24 * 60 * 60 * 1000
export const CLOUD_AGENTS_PROXY_TOKEN_TTL_MS = 15 * 60 * 1000
export const CLOUD_AGENTS_VM_TOKEN_TTL_MS = 15 * 60 * 1000
export const CLOUD_AGENTS_DEFAULT_VM_IDLE_STOP_MS = 45 * 60 * 1000
export const CLOUD_AGENTS_DEFAULT_VM_MAX_LIFETIME_MS = 21 * 24 * 60 * 60 * 1000

/** Minimal public JWK shape accepted for ES256 (P-256) or EdDSA (Ed25519) keys. */
export type CloudAgentPublicJwk =
  | { kty: 'EC'; crv: 'P-256'; x: string; y: string; alg?: 'ES256'; use?: 'sig'; kid?: string }
  | { kty: 'OKP'; crv: 'Ed25519'; x: string; alg?: 'EdDSA'; use?: 'sig'; kid?: string }

export type RegisteredDeviceKey = {
  deviceId: string
  label: string
  keyThumbprint: string
  createdAt: number
  lastUsedAt: number | null
  revokedAt: number | null
}

export type EnrolledAmikaMachine = {
  machineId: string
  name: string
  keyThumbprint: string
  createdAt: number
  lastUsedAt: number | null
  revokedAt: number | null
}

export type ProviderCredentialStatus = {
  provider: CloudAgentProvider
  credentialKind: CloudAgentCredentialKind
  state: 'active' | 'expiring' | 'expired'
  scope: string
  expiresAt: number
  accountEmail: string | null
  providerAccountId: string | null
  chatgptPlanType: string | null
  version: number
  createdAt: number
  updatedAt: number
  lastUsedAt: number | null
}

export type CloudVmRecord = {
  id: string
  name: string
  identityTier: CloudVmIdentityTier
  grantedScopes: CloudVmScope[]
  state: CloudVmState
  gceZone: string
  createdAt: number
  lastActiveAt: number
  idleStopMs: number
  maxLifetimeAt: number
  destroyedAt: number | null
}

export type CloudAgentAuditEvent = {
  at: number
  kind:
    | 'device.registered'
    | 'device.revoked'
    | 'credential.stored'
    | 'credential.deleted'
    | 'credential.refreshed'
    | 'machine.enrolled'
    | 'machine.revoked'
    | 'vm.created'
    | 'vm.started'
    | 'vm.stopped'
    | 'vm.pruned'
    | 'vm.tier_updated'
    | 'proxy_token.issued'
    | 'proxy_token.revoked'
    | 'workos.session_revoked'
    | 'workos.user_deleted'
  actorType: 'user' | 'machine' | 'vm' | 'system' | 'webhook'
  actorId: string | null
  provider: CloudAgentProvider | null
  sourceIp: string | null
  workosSid: string | null
}

export type PutClaudeCredentialInput = {
  provider: 'claude'
  credentialKind: 'claude_setup_token'
  accessToken: string
  scope: 'user:inference'
  expiresAt: number
  accountEmail?: string
}

export type PutCodexCredentialInput = {
  provider: 'codex'
  credentialKind: 'codex_oauth'
  accessToken: string
  refreshToken: string
  chatgptAccountId: string
  chatgptPlanType?: string | null
  expiresAt: number
  accountEmail?: string
}

export type PutProviderCredentialInput = PutClaudeCredentialInput | PutCodexCredentialInput

export type CloudAgentsControlRequest =
  | { version: 1; action: 'status' }
  | {
      version: 1
      action: 'register-device-key'
      deviceId: string
      label: string
      publicKey: CloudAgentPublicJwk
    }
  | { version: 1; action: 'revoke-device-key'; deviceId: string }
  | ({ version: 1; action: 'put-credential' } & PutProviderCredentialInput)
  | { version: 1; action: 'delete-credential'; provider: CloudAgentProvider }
  | {
      version: 1
      action: 'enroll-machine'
      machineId: string
      name: string
      publicKey: CloudAgentPublicJwk
    }
  | { version: 1; action: 'revoke-machine'; machineId: string }
  | {
      version: 1
      action: 'create-vm'
      name: string
      identityTier: CloudVmIdentityTier
      /** Optional explicit subset slices (e.g. workspace ids) for `subset` tier. */
      subsetGrants?: string[]
      idleStopMs?: number
      maxLifetimeMs?: number
    }
  | { version: 1; action: 'wake-vm'; vmId: string }
  | { version: 1; action: 'stop-vm'; vmId: string }
  | { version: 1; action: 'delete-vm'; vmId: string }
  | {
      version: 1
      action: 'update-vm-tier'
      vmId: string
      identityTier: CloudVmIdentityTier
      subsetGrants?: string[]
    }

export type CloudAgentsStatusResponse = {
  version: 1
  egressBaseUrl: string
  relayWsUrl: string
  devices: RegisteredDeviceKey[]
  machines: EnrolledAmikaMachine[]
  credentials: ProviderCredentialStatus[]
  vms: CloudVmRecord[]
  audit: CloudAgentAuditEvent[]
  /** Present on `create-vm` / `wake-vm` when returning the affected VM. */
  vm?: CloudVmRecord
  /** Exact monotonic state_version claimed by `stop-vm` / `delete-vm` (internal disconnect scoping). */
  stoppedStateVersion?: number
}

/**
 * Sent by an enrolled unattended Amika Mac to exchange a signed PoP assertion
 * for a short-lived, revocable GCP Egress Gateway token.
 */
export type ProxyTokenExchangeRequest = {
  version: 1
  machineId: string
  providers: CloudAgentProvider[]
}

export type ProxyTokenResponse = {
  version: 1
  proxyToken: string
  jti: string
  expiresAt: number
  egressBaseUrl: string
  providers: CloudAgentProvider[]
}

/** Claims embedded in a GCP KMS-signed Scoped VM Token (ES256 JWT). */
export type ScopedVmTokenClaims = {
  iss: string
  aud: 'radius-vm-runtime'
  sub: string
  jti: string
  vm_id: string
  tier: CloudVmIdentityTier
  scopes: CloudVmScope[]
  subset_grants?: string[]
  iat: number
  exp: number
}

/** Claims embedded in a GCP KMS-signed Egress Proxy Token (ES256 JWT). */
export type EgressProxyTokenClaims = {
  iss: string
  aud: 'radius-egress-gateway'
  sub: string
  jti: string
  subject_type: 'cloud_vm' | 'amika_machine'
  subject_id: string
  providers: CloudAgentProvider[]
  iat: number
  exp: number
}

/**
 * Option B Cloud Relay + WebRTC signaling wire envelope.
 * Used between `radius-vm-agent` <-> GCP Cloud Relay <-> Radius clients.
 */
export type RelayEnvelope =
  | {
      type: 'agent.hello'
      vmId: string
      agentVersion: string
      xnuGuestIp: string
      streamPort: number
    }
  | {
      type: 'agent.tokens'
      vmId: string
      scopedVmToken: string
      scopedVmTokenExpiresAt: number
      proxyToken: string
      proxyTokenExpiresAt: number
      egressBaseUrl: string
    }
  | {
      type: 'agent.revoke_tokens'
      vmId: string
      reason: string
    }
  | {
      type: 'rpc.request'
      requestId: string
      vmId: string
      method: 'exec' | 'spawn' | 'stdin' | 'kill' | 'health' | 'launch_radius'
      payload: Record<string, unknown>
    }
  | {
      type: 'rpc.response'
      requestId: string
      vmId: string
      ok: boolean
      result?: unknown
      error?: string
    }
  | {
      type: 'stream.chunk'
      requestId: string
      vmId: string
      stream: 'stdout' | 'stderr' | 'exit'
      data: string
      encoding?: 'utf8' | 'base64'
      exitCode?: number | null
    }
  | {
      type: 'webrtc.offer'
      sessionId: string
      vmId: string
      sdp: string
      iceServers?: Array<{ urls: string | string[]; username?: string; credential?: string }>
    }
  | {
      type: 'webrtc.answer'
      sessionId: string
      vmId: string
      sdp: string
    }
  | {
      type: 'webrtc.ice'
      sessionId: string
      vmId: string
      candidate: Record<string, unknown>
    }
  | { type: 'vm.ping'; at: number }
  | { type: 'vm.pong'; at: number }

export function scopesForVmIdentityTier(tier: CloudVmIdentityTier): CloudVmScope[] {
  const base: CloudVmScope[] = ['vm:onboarding_bypass', 'egress:claude', 'egress:codex', 'relay:session']
  if (tier === 'subset') return [...base, 'identity:subset_read']
  if (tier === 'full') return [...base, 'identity:subset_read', 'identity:full_data']
  return base
}

export const isCloudAgentMachineId = (value: unknown): value is string =>
  typeof value === 'string' && /^m_[0-9a-f]{32}$/.test(value)

export const isCloudAgentDeviceId = (value: unknown): value is string =>
  typeof value === 'string' && /^d_[0-9a-f]{32}$/.test(value)

export const isCloudVmId = (value: unknown): value is string =>
  typeof value === 'string' && /^vm_[0-9a-f]{24,32}$/.test(value)

export const isSafeDisplayName = (value: unknown): value is string =>
  // eslint-disable-next-line no-control-regex
  typeof value === 'string' && value.trim().length > 0 && value.length <= 64 && !/[\u0000-\u001f\u007f]/.test(value)

export const isCloudAgentProvider = (value: unknown): value is CloudAgentProvider =>
  typeof value === 'string' && (CLOUD_AGENT_PROVIDERS as readonly string[]).includes(value)

export const isCloudVmIdentityTier = (value: unknown): value is CloudVmIdentityTier =>
  typeof value === 'string' && (CLOUD_VM_IDENTITY_TIERS as readonly string[]).includes(value)

export const isClaudeSetupToken = (value: unknown): value is string =>
  typeof value === 'string' && /^sk-ant-oat\d{2}-[A-Za-z0-9_-]{32,480}$/.test(value)

export const isNonEmptyToken = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length >= 16 && value.length <= 8192 && !/[\r\n]/.test(value)

export const isEmailLike = (value: unknown): value is string =>
  typeof value === 'string' && /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(value)

const BASE64URL_RE = /^[A-Za-z0-9_-]{32,128}$/

export function parsePublicJwk(value: unknown): CloudAgentPublicJwk {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid public key')
  const jwk = value as Record<string, unknown>
  // Never accept a private key material parameter (`d`).
  if ('d' in jwk) throw new Error('Private key material is not allowed')
  if (jwk.kty === 'EC' && jwk.crv === 'P-256') {
    if (typeof jwk.x !== 'string' || !BASE64URL_RE.test(jwk.x)) throw new Error('Invalid EC public key x')
    if (typeof jwk.y !== 'string' || !BASE64URL_RE.test(jwk.y)) throw new Error('Invalid EC public key y')
    return {
      kty: 'EC',
      crv: 'P-256',
      x: jwk.x,
      y: jwk.y,
      alg: 'ES256',
      use: 'sig',
      ...(typeof jwk.kid === 'string' && jwk.kid.length <= 128 ? { kid: jwk.kid } : {}),
    }
  }
  if (jwk.kty === 'OKP' && jwk.crv === 'Ed25519') {
    if (typeof jwk.x !== 'string' || !BASE64URL_RE.test(jwk.x)) throw new Error('Invalid Ed25519 public key x')
    return {
      kty: 'OKP',
      crv: 'Ed25519',
      x: jwk.x,
      alg: 'EdDSA',
      use: 'sig',
      ...(typeof jwk.kid === 'string' && jwk.kid.length <= 128 ? { kid: jwk.kid } : {}),
    }
  }
  throw new Error('Unsupported public key algorithm (must be EC P-256 or OKP Ed25519)')
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid ${label}`)
  return value as Record<string, unknown>
}

function assertOnlyKeys(obj: Record<string, unknown>, allowed: readonly string[], label: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) throw new Error(`Unexpected field in ${label}`)
  }
}

function parseSubsetGrants(value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > 32) throw new Error('Invalid subsetGrants')
  const cleaned: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || !/^[A-Za-z0-9:._/-]{1,128}$/.test(item)) {
      throw new Error('Invalid subsetGrants entry')
    }
    cleaned.push(item)
  }
  return cleaned
}

export function parseCloudAgentsControlRequest(value: unknown): CloudAgentsControlRequest {
  const label = 'cloud agents control request'
  const req = asRecord(value, label)
  if (req.version !== CLOUD_AGENTS_API_VERSION) throw new Error(`Invalid ${label}`)

  switch (req.action) {
    case 'status':
      assertOnlyKeys(req, ['version', 'action'], label)
      return { version: 1, action: 'status' }

    case 'register-device-key':
      assertOnlyKeys(req, ['version', 'action', 'deviceId', 'label', 'publicKey'], label)
      if (!isCloudAgentDeviceId(req.deviceId)) throw new Error('Invalid deviceId')
      if (!isSafeDisplayName(req.label)) throw new Error('Invalid device label')
      return {
        version: 1,
        action: 'register-device-key',
        deviceId: req.deviceId,
        label: req.label.trim(),
        publicKey: parsePublicJwk(req.publicKey),
      }

    case 'revoke-device-key':
      assertOnlyKeys(req, ['version', 'action', 'deviceId'], label)
      if (!isCloudAgentDeviceId(req.deviceId)) throw new Error('Invalid deviceId')
      return { version: 1, action: 'revoke-device-key', deviceId: req.deviceId }

    case 'put-credential': {
      if (req.provider === 'claude') {
        assertOnlyKeys(
          req,
          ['version', 'action', 'provider', 'credentialKind', 'accessToken', 'scope', 'expiresAt', 'accountEmail'],
          label,
        )
        if (req.credentialKind !== 'claude_setup_token') throw new Error('Invalid credentialKind')
        if (!isClaudeSetupToken(req.accessToken)) throw new Error('Invalid Claude token')
        if (req.scope !== 'user:inference') throw new Error('Invalid Claude scope')
        if (typeof req.expiresAt !== 'number' || !Number.isSafeInteger(req.expiresAt) || req.expiresAt <= 0) {
          throw new Error('Invalid expiresAt')
        }
        if (req.accountEmail !== undefined && !isEmailLike(req.accountEmail)) throw new Error('Invalid accountEmail')
        return {
          version: 1,
          action: 'put-credential',
          provider: 'claude',
          credentialKind: 'claude_setup_token',
          accessToken: req.accessToken,
          scope: 'user:inference',
          expiresAt: req.expiresAt,
          ...(typeof req.accountEmail === 'string' ? { accountEmail: req.accountEmail.toLowerCase() } : {}),
        }
      }
      if (req.provider === 'codex') {
        assertOnlyKeys(
          req,
          [
            'version',
            'action',
            'provider',
            'credentialKind',
            'accessToken',
            'refreshToken',
            'chatgptAccountId',
            'chatgptPlanType',
            'expiresAt',
            'accountEmail',
          ],
          label,
        )
        if (req.credentialKind !== 'codex_oauth') throw new Error('Invalid credentialKind')
        if (!isNonEmptyToken(req.accessToken)) throw new Error('Invalid Codex accessToken')
        if (!isNonEmptyToken(req.refreshToken)) throw new Error('Invalid Codex refreshToken')
        if (typeof req.chatgptAccountId !== 'string' || !/^[A-Za-z0-9_-]{4,128}$/.test(req.chatgptAccountId)) {
          throw new Error('Invalid chatgptAccountId')
        }
        if (
          req.chatgptPlanType !== undefined
          && req.chatgptPlanType !== null
          && (typeof req.chatgptPlanType !== 'string' || req.chatgptPlanType.length > 64)
        ) {
          throw new Error('Invalid chatgptPlanType')
        }
        if (typeof req.expiresAt !== 'number' || !Number.isSafeInteger(req.expiresAt) || req.expiresAt <= 0) {
          throw new Error('Invalid expiresAt')
        }
        if (req.accountEmail !== undefined && !isEmailLike(req.accountEmail)) throw new Error('Invalid accountEmail')
        return {
          version: 1,
          action: 'put-credential',
          provider: 'codex',
          credentialKind: 'codex_oauth',
          accessToken: req.accessToken,
          refreshToken: req.refreshToken,
          chatgptAccountId: req.chatgptAccountId,
          ...(req.chatgptPlanType !== undefined ? { chatgptPlanType: req.chatgptPlanType as string | null } : {}),
          expiresAt: req.expiresAt,
          ...(typeof req.accountEmail === 'string' ? { accountEmail: req.accountEmail.toLowerCase() } : {}),
        }
      }
      throw new Error('Invalid provider')
    }

    case 'delete-credential':
      assertOnlyKeys(req, ['version', 'action', 'provider'], label)
      if (!isCloudAgentProvider(req.provider)) throw new Error('Invalid provider')
      return { version: 1, action: 'delete-credential', provider: req.provider }

    case 'enroll-machine':
      assertOnlyKeys(req, ['version', 'action', 'machineId', 'name', 'publicKey'], label)
      if (!isCloudAgentMachineId(req.machineId)) throw new Error('Invalid machineId')
      if (!isSafeDisplayName(req.name)) throw new Error('Invalid machine name')
      return {
        version: 1,
        action: 'enroll-machine',
        machineId: req.machineId,
        name: req.name.trim(),
        publicKey: parsePublicJwk(req.publicKey),
      }

    case 'revoke-machine':
      assertOnlyKeys(req, ['version', 'action', 'machineId'], label)
      if (!isCloudAgentMachineId(req.machineId)) throw new Error('Invalid machineId')
      return { version: 1, action: 'revoke-machine', machineId: req.machineId }

    case 'create-vm': {
      assertOnlyKeys(req, ['version', 'action', 'name', 'identityTier', 'subsetGrants', 'idleStopMs', 'maxLifetimeMs'], label)
      if (!isSafeDisplayName(req.name)) throw new Error('Invalid VM name')
      if (!isCloudVmIdentityTier(req.identityTier)) throw new Error('Invalid identityTier')
      const subsetGrants = parseSubsetGrants(req.subsetGrants)
      if (
        req.idleStopMs !== undefined
        && (typeof req.idleStopMs !== 'number' || !Number.isSafeInteger(req.idleStopMs) || req.idleStopMs < 5 * 60_000 || req.idleStopMs > 24 * 60 * 60_000)
      ) {
        throw new Error('Invalid idleStopMs')
      }
      if (
        req.maxLifetimeMs !== undefined
        && (typeof req.maxLifetimeMs !== 'number' || !Number.isSafeInteger(req.maxLifetimeMs) || req.maxLifetimeMs < 60 * 60_000 || req.maxLifetimeMs > 90 * 24 * 60 * 60_000)
      ) {
        throw new Error('Invalid maxLifetimeMs')
      }
      return {
        version: 1,
        action: 'create-vm',
        name: req.name.trim(),
        identityTier: req.identityTier,
        ...(subsetGrants ? { subsetGrants } : {}),
        ...(typeof req.idleStopMs === 'number' ? { idleStopMs: req.idleStopMs } : {}),
        ...(typeof req.maxLifetimeMs === 'number' ? { maxLifetimeMs: req.maxLifetimeMs } : {}),
      }
    }

    case 'wake-vm':
      assertOnlyKeys(req, ['version', 'action', 'vmId'], label)
      if (!isCloudVmId(req.vmId)) throw new Error('Invalid vmId')
      return { version: 1, action: 'wake-vm', vmId: req.vmId }

    case 'stop-vm':
      assertOnlyKeys(req, ['version', 'action', 'vmId'], label)
      if (!isCloudVmId(req.vmId)) throw new Error('Invalid vmId')
      return { version: 1, action: 'stop-vm', vmId: req.vmId }

    case 'delete-vm':
      assertOnlyKeys(req, ['version', 'action', 'vmId'], label)
      if (!isCloudVmId(req.vmId)) throw new Error('Invalid vmId')
      return { version: 1, action: 'delete-vm', vmId: req.vmId }

    case 'update-vm-tier': {
      assertOnlyKeys(req, ['version', 'action', 'vmId', 'identityTier', 'subsetGrants'], label)
      if (!isCloudVmId(req.vmId)) throw new Error('Invalid vmId')
      if (!isCloudVmIdentityTier(req.identityTier)) throw new Error('Invalid identityTier')
      const subsetGrants = parseSubsetGrants(req.subsetGrants)
      return {
        version: 1,
        action: 'update-vm-tier',
        vmId: req.vmId,
        identityTier: req.identityTier,
        ...(subsetGrants ? { subsetGrants } : {}),
      }
    }

    default:
      throw new Error(`Invalid ${label}`)
  }
}

export function parseProxyTokenExchangeRequest(value: unknown): ProxyTokenExchangeRequest {
  const label = 'proxy token exchange request'
  const req = asRecord(value, label)
  assertOnlyKeys(req, ['version', 'machineId', 'providers'], label)
  if (req.version !== CLOUD_AGENTS_API_VERSION) throw new Error(`Invalid ${label}`)
  if (!isCloudAgentMachineId(req.machineId)) throw new Error('Invalid machineId')
  if (!Array.isArray(req.providers) || req.providers.length === 0 || req.providers.length > CLOUD_AGENT_PROVIDERS.length) {
    throw new Error('Invalid providers')
  }
  const unique = new Set<CloudAgentProvider>()
  for (const p of req.providers) {
    if (!isCloudAgentProvider(p)) throw new Error('Invalid provider')
    unique.add(p)
  }
  return { version: 1, machineId: req.machineId, providers: [...unique] }
}
