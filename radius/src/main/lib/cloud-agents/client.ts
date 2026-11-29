import { hostname } from 'node:os'
import type {
  CloudAgentProvider,
  CloudAgentPublicJwk,
  CloudAgentsControlRequest,
  CloudAgentsStatusResponse,
  CloudVmIdentityTier,
  ProxyTokenResponse,
  PutClaudeCredentialInput,
  PutCodexCredentialInput,
} from '@inspector/contracts/cloud-agents'
import { createPopAssertion, getOrCreatePopKey, type PopKeyStorage, type StoredPopKeyRecord } from './device-pop.ts'

/**
 * Typed HTTP client for the Radius GCP Cloud Agents Control Plane.
 *
 * - User calls carry a Radius WorkOS access token + Secure Enclave/Keychain
 *   Device PoP signature (`x-radius-pop`, `x-radius-device-id`).
 * - Unattended Amika Mac calls exchange a Machine PoP signature for a
 *   short-lived, revocable Egress Gateway token (never raw provider secrets).
 */
export interface CloudAgentsClientOptions {
  baseUrl: string
  getWorkOSAccessToken?: () => Promise<string | null>
  /** Optional interactive step-up sign-in hook invoked when the server returns `step_up_auth_required`. */
  onStepUpAuthRequired?: (signal?: AbortSignal) => Promise<boolean>
  deviceKeyStorage?: PopKeyStorage
  deviceLabel?: string
  fetchImpl?: typeof fetch
  now?: () => number
}

export class CloudAgentsClientError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`Cloud Agents request failed (${status}: ${code})`)
    this.name = 'CloudAgentsClientError'
  }
}

export function cloudAgentsBaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.RADIUS_CLOUD_AGENTS_URL?.trim()
  if (!raw) return null
  return raw.replace(/\/$/, '')
}

export function createCloudAgentsClient(options: CloudAgentsClientOptions) {
  const baseUrl = options.baseUrl.replace(/\/$/, '')
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? Date.now
  let ensuredDeviceKey: StoredPopKeyRecord | null = null

  async function postControl(
    request: CloudAgentsControlRequest,
    popRecord: StoredPopKeyRecord | null,
    signal?: AbortSignal,
  ): Promise<CloudAgentsStatusResponse> {
    if (signal?.aborted) {
      const abortErr = new Error('The operation was aborted.')
      abortErr.name = 'AbortError'
      throw abortErr
    }
    const token = await options.getWorkOSAccessToken?.()
    if (signal?.aborted) {
      const abortErr = new Error('The operation was aborted.')
      abortErr.name = 'AbortError'
      throw abortErr
    }
    if (!token) throw new CloudAgentsClientError(401, 'workos_token_missing')
    const path = '/v1/control'
    const rawBody = JSON.stringify(request)
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    }
    if (popRecord) {
      headers['x-radius-device-id'] = popRecord.subjectId
      headers['x-radius-pop'] = createPopAssertion({
        record: popRecord,
        audience: 'radius-control-plane',
        method: 'POST',
        path,
        rawBody,
        nowMs: now(),
      })
    }
    const timeoutSignal = AbortSignal.timeout(15_000)
    const fetchSignal = signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method: 'POST',
      headers,
      body: rawBody,
      signal: fetchSignal,
    })
    const body = (await response.json().catch(() => ({}))) as { error?: string } & Partial<CloudAgentsStatusResponse>
    if (!response.ok) throw new CloudAgentsClientError(response.status, body.error ?? 'request_failed')
    return body as CloudAgentsStatusResponse
  }

  /** Ensures this primary Mac has a registered Device PoP key before mutating credentials or VMs. */
  async function ensureDeviceKeyRegistered(signal?: AbortSignal): Promise<StoredPopKeyRecord> {
    if (ensuredDeviceKey) return ensuredDeviceKey
    const { record } = await getOrCreatePopKey({
      kind: 'device',
      storage: options.deviceKeyStorage,
    })
    const label = (options.deviceLabel ?? hostname() ?? 'Radius Mac').slice(0, 64)
    const registerReq: CloudAgentsControlRequest = {
      version: 1,
      action: 'register-device-key',
      deviceId: record.subjectId,
      label,
      publicKey: record.publicJwk,
    }
    try {
      // Always attach Device PoP (proves key possession on first bootstrap AND satisfies
      // existing-device PoP verification on subsequent sessions).
      await postControl(registerReq, record, signal)
    } catch (error) {
      if (
        !signal?.aborted
        && error instanceof CloudAgentsClientError
        && error.code === 'step_up_auth_required'
        && options.onStepUpAuthRequired
      ) {
        const refreshed = await options.onStepUpAuthRequired(signal)
        if (refreshed && !signal?.aborted) {
          await postControl(registerReq, record, signal)
          ensuredDeviceKey = record
          return record
        }
      }
      throw error
    }
    ensuredDeviceKey = record
    return record
  }

  return {
    async status(): Promise<CloudAgentsStatusResponse> {
      return await postControl({ version: 1, action: 'status' }, null)
    },

    async putClaudeCredential(
      input: Omit<PutClaudeCredentialInput, 'provider' | 'credentialKind' | 'scope'>,
      callOptions: { signal?: AbortSignal } = {},
    ): Promise<CloudAgentsStatusResponse> {
      const device = await ensureDeviceKeyRegistered(callOptions.signal)
      return await postControl(
        {
          version: 1,
          action: 'put-credential',
          provider: 'claude',
          credentialKind: 'claude_setup_token',
          scope: 'user:inference',
          ...input,
        },
        device,
        callOptions.signal,
      )
    },

    async putCodexCredential(
      input: Omit<PutCodexCredentialInput, 'provider' | 'credentialKind'>,
      callOptions: { signal?: AbortSignal } = {},
    ): Promise<CloudAgentsStatusResponse> {
      const device = await ensureDeviceKeyRegistered(callOptions.signal)
      return await postControl(
        {
          version: 1,
          action: 'put-credential',
          provider: 'codex',
          credentialKind: 'codex_oauth',
          ...input,
        },
        device,
        callOptions.signal,
      )
    },

    async deleteCredential(provider: CloudAgentProvider): Promise<CloudAgentsStatusResponse> {
      const device = await ensureDeviceKeyRegistered()
      return await postControl({ version: 1, action: 'delete-credential', provider }, device)
    },

    async enrollAmikaMachine(machineId: string, name: string, publicKey: CloudAgentPublicJwk): Promise<CloudAgentsStatusResponse> {
      const device = await ensureDeviceKeyRegistered()
      return await postControl({ version: 1, action: 'enroll-machine', machineId, name, publicKey }, device)
    },

    async revokeAmikaMachine(machineId: string): Promise<CloudAgentsStatusResponse> {
      const device = await ensureDeviceKeyRegistered()
      return await postControl({ version: 1, action: 'revoke-machine', machineId }, device)
    },

    async createCloudVm(input: {
      name: string
      identityTier: CloudVmIdentityTier
      subsetGrants?: string[]
      idleStopMs?: number
      maxLifetimeMs?: number
    }): Promise<CloudAgentsStatusResponse> {
      const device = await ensureDeviceKeyRegistered()
      return await postControl({ version: 1, action: 'create-vm', ...input }, device)
    },

    async wakeCloudVm(vmId: string): Promise<CloudAgentsStatusResponse> {
      return await postControl({ version: 1, action: 'wake-vm', vmId }, null)
    },

    async stopCloudVm(vmId: string): Promise<CloudAgentsStatusResponse> {
      return await postControl({ version: 1, action: 'stop-vm', vmId }, null)
    },

    async deleteCloudVm(vmId: string): Promise<CloudAgentsStatusResponse> {
      const device = await ensureDeviceKeyRegistered()
      return await postControl({ version: 1, action: 'delete-vm', vmId }, device)
    },

    async updateCloudVmTier(vmId: string, identityTier: CloudVmIdentityTier, subsetGrants?: string[]): Promise<CloudAgentsStatusResponse> {
      const device = await ensureDeviceKeyRegistered()
      return await postControl(
        { version: 1, action: 'update-vm-tier', vmId, identityTier, ...(subsetGrants ? { subsetGrants } : {}) },
        device,
      )
    },

    /**
     * Called by an enrolled unattended Amika Mac (no user WorkOS token required)
     * to exchange its Ed25519 PoP signature for a short-lived Egress Gateway token.
     */
    async exchangeAmikaMachineProxyToken(
      machineKey: StoredPopKeyRecord,
      providers: CloudAgentProvider[] = ['claude', 'codex'],
    ): Promise<ProxyTokenResponse> {
      const path = '/v1/proxy-tokens/exchange'
      const rawBody = JSON.stringify({ version: 1, machineId: machineKey.subjectId, providers })
      const pop = createPopAssertion({
        record: machineKey,
        audience: 'radius-proxy-exchange',
        method: 'POST',
        path,
        rawBody,
        nowMs: now(),
      })
      const response = await fetchImpl(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-radius-pop': pop },
        body: rawBody,
        signal: AbortSignal.timeout(15_000),
      })
      const body = (await response.json().catch(() => ({}))) as { error?: string } & Partial<ProxyTokenResponse>
      if (!response.ok) throw new CloudAgentsClientError(response.status, body.error ?? 'exchange_failed')
      return body as ProxyTokenResponse
    },
  }
}

export type CloudAgentsClient = ReturnType<typeof createCloudAgentsClient>
