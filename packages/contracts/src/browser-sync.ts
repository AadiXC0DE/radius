/** Wire protocol contains ciphertext only. Browsing payloads never belong on the server. */
export const SYNC_VERSION = 1
export const SYNC_MAX_DOCUMENT_BYTES = 750_000
export const SYNC_MAX_ACCOUNT_BYTES = 8_000_000
export const SYNC_MAX_DOCUMENTS = 256
export const SYNC_MAX_DEVICES = 32
export const SYNC_MAX_BATCH = 4

export type SyncDocument = {
  id: string
  revision: number
  ciphertext: string
  writer: string
  updatedAt: number
}
export type SyncDevice = { id: string; createdAt: number; lastSeenAt: number; revokedAt?: number }
export type SyncChange = { id: string; baseRevision: number; ciphertext: string }
export type SyncRequest = {
  version: 1
  action: 'create' | 'join' | 'exchange' | 'revoke'
  deviceId: string
  deviceSecret: string
  keyId?: string
  cursor?: number
  changes?: SyncChange[]
  targetDeviceId?: string
}
export type SyncResponse = {
  version: 1
  cursor: number
  devices: SyncDevice[]
  documents: SyncDocument[]
  conflicts: string[]
  accepted: Array<{ id: string; revision: number }>
  more: boolean
}

export const syncId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{16,96}$/.test(value)
export const syncDocumentId = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:(?:profile|bookmarks|device):[a-zA-Z0-9_-]{16,96}|tabs:[a-zA-Z0-9_-]{16,96}:[a-zA-Z0-9_-]{16,96})$/.test(value)
export const syncSecret = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(value)

export function parseSyncRequest(value: unknown): SyncRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid sync request')
  const request = value as SyncRequest
  if (request.version !== 1 || !['create', 'join', 'exchange', 'revoke'].includes(request.action)
    || !syncId(request.deviceId) || !syncSecret(request.deviceSecret)) throw new Error('Invalid sync request')
  if (request.action === 'create' || request.action === 'join') {
    if (!syncSecret(request.keyId)) throw new Error('Invalid sync key identifier')
  }
  if (request.cursor !== undefined && (!Number.isSafeInteger(request.cursor) || request.cursor < 0)) throw new Error('Invalid cursor')
  if (request.action === 'revoke' && !syncId(request.targetDeviceId)) throw new Error('Invalid device')
  if (request.changes !== undefined) {
    if (request.action !== 'exchange' || !Array.isArray(request.changes) || request.changes.length > SYNC_MAX_BATCH) throw new Error('Invalid changes')
    const ids = new Set<string>()
    for (const change of request.changes) {
      if (!change || !syncDocumentId(change.id) || ids.has(change.id)
        || !Number.isSafeInteger(change.baseRevision) || change.baseRevision < 0
        || typeof change.ciphertext !== 'string' || change.ciphertext.length < 40
        || change.ciphertext.length > SYNC_MAX_DOCUMENT_BYTES || !/^[a-zA-Z0-9_-]+$/.test(change.ciphertext)) throw new Error('Invalid change')
      ids.add(change.id)
    }
  }
  return request
}
