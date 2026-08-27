import { SecureJsonStore } from '@main/lib/storage/secure-json-store.ts'

export const AGENT_HARNESS_SECRET_STORE_FILE = 'agent-harness-secrets.json'

export type AgentHarnessSecretReference = {
  harnessId: string
  setupLaneId: string
  fieldId: string
}

type AgentHarnessSecretStoreSchema = {
  version: 1
  secrets: Record<string, string>
}

type AgentHarnessSecretStoreBackend = Pick<
  SecureJsonStore<AgentHarnessSecretStoreSchema>,
  'load' | 'save' | 'clear'
>

export type AgentHarnessSecretStoreOptions = {
  createBackend?: () => AgentHarnessSecretStoreBackend
}

function isSecretStoreSchema(value: unknown): value is AgentHarnessSecretStoreSchema {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.version !== 1 || !record.secrets || typeof record.secrets !== 'object' || Array.isArray(record.secrets)) {
    return false
  }
  return Object.entries(record.secrets as Record<string, unknown>).every(([key, secret]) => (
    key.length > 0 && typeof secret === 'string' && secret.length > 0
  ))
}

function defaultBackend(): AgentHarnessSecretStoreBackend {
  return new SecureJsonStore<AgentHarnessSecretStoreSchema>({
    fileName: AGENT_HARNESS_SECRET_STORE_FILE,
    validate: isSecretStoreSchema,
  })
}

export function agentHarnessSecretKey(reference: AgentHarnessSecretReference): string {
  const parts = [reference.harnessId, reference.setupLaneId, reference.fieldId]
    .map((part) => part.trim())
  if (parts.some((part) => !part || part.includes(':'))) {
    throw new Error('Harness secret identifiers must be non-empty and cannot contain colons.')
  }
  return parts.join(':')
}

function emptySecretState(): AgentHarnessSecretStoreSchema {
  return { version: 1, secrets: {} }
}

/** Main-process-only encrypted storage for harness-owned secret fields. */
export class AgentHarnessSecretStore {
  private readonly createBackend: () => AgentHarnessSecretStoreBackend
  private mutationQueue: Promise<void> = Promise.resolve()

  constructor(options: AgentHarnessSecretStoreOptions = {}) {
    this.createBackend = options.createBackend ?? defaultBackend
  }

  async get(reference: AgentHarnessSecretReference): Promise<string | null> {
    const state = await this.createBackend().load()
    return state?.secrets[agentHarnessSecretKey(reference)] ?? null
  }

  async getLaneSecrets(
    harnessId: string,
    setupLaneId: string,
    fieldIds: readonly string[],
  ): Promise<Record<string, string>> {
    const state = await this.createBackend().load()
    if (!state) return {}
    const result: Record<string, string> = {}
    for (const fieldId of fieldIds) {
      const value = state.secrets[agentHarnessSecretKey({ harnessId, setupLaneId, fieldId })]
      if (value) result[fieldId] = value
    }
    return result
  }

  async set(reference: AgentHarnessSecretReference, value: string): Promise<void> {
    const secret = value.trim()
    if (!secret) throw new Error('Secret values cannot be empty.')
    await this.mutate(async () => {
      const key = agentHarnessSecretKey(reference)
      const state = await this.createBackend().load() ?? emptySecretState()
      const next: AgentHarnessSecretStoreSchema = {
        version: 1,
        secrets: { ...state.secrets, [key]: secret },
      }
      await this.createBackend().save(next)
      const verified = await this.createBackend().load()
      if (verified?.secrets[key] !== secret) {
        throw new Error(`Encrypted harness secret verification failed for ${key}.`)
      }
    })
  }

  async clear(reference: AgentHarnessSecretReference): Promise<void> {
    await this.mutate(async () => {
      const key = agentHarnessSecretKey(reference)
      const state = await this.createBackend().load()
      if (!state || !(key in state.secrets)) return
      const secrets = { ...state.secrets }
      delete secrets[key]
      const backend = this.createBackend()
      if (Object.keys(secrets).length === 0) await backend.clear()
      else await backend.save({ version: 1, secrets })
      const verified = await this.createBackend().load()
      if (verified?.secrets[key]) {
        throw new Error(`Encrypted harness secret removal verification failed for ${key}.`)
      }
    })
  }

  private async mutate(operation: () => Promise<void>): Promise<void> {
    const next = this.mutationQueue.then(operation, operation)
    this.mutationQueue = next.catch(() => {})
    await next
  }
}

export const agentHarnessSecretStore = new AgentHarnessSecretStore()
