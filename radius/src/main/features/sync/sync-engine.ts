import type { SyncChange, SyncDevice, SyncRequest, SyncResponse } from '../../../../../packages/contracts/src/browser-sync'
import { SYNC_MAX_BATCH, SYNC_MAX_DOCUMENT_BYTES, SYNC_MAX_DEVICES, syncDocumentId, syncId } from '../../../../../packages/contracts/src/browser-sync'
import { decryptSyncMap, encryptSyncMap } from './sync-crypto'
import { editSyncMap, emptySyncMap, mergeSyncMaps, readSyncMap, syncApplyRemovalIds, reconcileSyncApplyRemovals, type SyncMap, type SyncValues } from './sync-model'

export type LocalSyncDocument = {
  map: SyncMap
  applied: SyncValues
  revision: number
  dirty: boolean
  pending?: { ciphertext: string; baseRevision: number; map: SyncMap }
  /** Durable intent for native removals whose post-apply capture may not survive. */
  applyingRemovals?: string[]
  updatedAt?: number
}
export type SyncEngineState = {
  version: 1
  account: string
  deviceId: string
  cursor: number
  documents: Record<string, LocalSyncDocument>
  devices: SyncDevice[]
  lastSuccess?: number
}
export interface SyncAdapter {
  canUpload?: boolean
  capture(): Promise<SyncValues>
  /** Must be idempotent. Apply only changed fields; do not replace native stores. */
  apply(values: SyncValues): Promise<void>
}
export type SyncEngineOptions = {
  state: SyncEngineState
  secret: string
  deviceSecret: string
  save(): Promise<void>
  send(request: SyncRequest): Promise<SyncResponse>
  isCurrent(): boolean
  adapters(): Map<string, SyncAdapter>
}

export class SyncEngine {
  constructor(private readonly options: SyncEngineOptions) {}
  private assertCurrent() { if (!this.options.isCurrent()) throw new Error('Sync account changed; operation stopped') }
  private document(id: string): LocalSyncDocument {
    return this.options.state.documents[id] ??= { map: emptySyncMap(), applied: {}, revision: 0, dirty: false }
  }
  async exchange(): Promise<boolean> {
    const o = this.options
    this.assertCurrent()
    const adapters = o.adapters()
    for (const [id, adapter] of adapters) {
      this.assertCurrent()
      const doc = this.document(id)
      const local = await adapter.capture()
      this.assertCurrent()
      const baseline = reconcileSyncApplyRemovals(doc.applied, local, doc.applyingRemovals)
      const edited = editSyncMap(doc.map, baseline, local, o.state.deviceId)
      if (edited.clock !== doc.map.clock) { doc.map = edited; doc.dirty = true }
      doc.applied = local
    }
    const changes: SyncChange[] = []
    for (const [id, doc] of Object.entries(o.state.documents)) {
      if (!adapters.has(id) || adapters.get(id)?.canUpload === false || !doc.dirty) continue
      // Preserve bytes over retries so a lost HTTP acknowledgement is idempotent.
      if (!doc.pending) doc.pending = { ciphertext: encryptSyncMap(o.secret, o.state.account, id, doc.map), baseRevision: doc.revision, map: structuredClone(doc.map) }
      if (doc.pending.ciphertext.length > SYNC_MAX_DOCUMENT_BYTES) throw new Error('Sync profile is too large; pause bookmarks for this profile')
      changes.push({ id, ciphertext: doc.pending.ciphertext, baseRevision: doc.pending.baseRevision })
      if (changes.length === SYNC_MAX_BATCH) break
    }
    await o.save() // Queue is durable before the network request.
    this.assertCurrent()
    const response = await o.send({ version: 1, action: 'exchange', deviceId: o.state.deviceId, deviceSecret: o.deviceSecret, cursor: o.state.cursor, changes })
    this.assertCurrent()
    if (response.version !== 1 || !Number.isSafeInteger(response.cursor) || response.cursor < o.state.cursor || !Array.isArray(response.documents) || !Array.isArray(response.devices) || !Array.isArray(response.accepted) || !Array.isArray(response.conflicts)) throw new Error('Invalid sync response')
    if (response.documents.length > SYNC_MAX_BATCH || response.devices.length > SYNC_MAX_DEVICES
      || response.devices.some(device => !syncId(device.id) || !Number.isFinite(device.lastSeenAt))
      || response.documents.some(doc => !syncDocumentId(doc.id) || !Number.isSafeInteger(doc.revision) || doc.revision < 1 || doc.revision > response.cursor || typeof doc.ciphertext !== 'string' || doc.ciphertext.length > SYNC_MAX_DOCUMENT_BYTES)) throw new Error('Invalid sync response')
    // Validate and authenticate the complete download before accepting any cursor.
    const incoming = response.documents.map(remote => ({ remote, map: decryptSyncMap(o.secret, o.state.account, remote.id, remote.ciphertext) }))
    for (const { remote, map } of incoming) {
      const doc = this.document(remote.id)
      if (remote.revision < doc.revision) continue
      doc.map = mergeSyncMaps(doc.map, map)
      doc.revision = remote.revision
      doc.updatedAt = remote.updatedAt
      doc.dirty = Object.keys(doc.map.cells).some(key => JSON.stringify(doc.map.cells[key]) !== JSON.stringify(map.cells[key]))
    }
    for (const change of changes) {
      const doc = this.document(change.id)
      const sent = doc.pending
      if (!sent) throw new Error('Sync queue acknowledgement mismatch')
      if (response.conflicts.includes(change.id)) {
        doc.dirty = true
      } else {
        const acknowledgement = response.accepted.find(item => item.id === change.id)
        if (!acknowledgement || !Number.isSafeInteger(acknowledgement.revision) || acknowledgement.revision < sent.baseRevision) throw new Error('Sync acknowledgement omitted committed document')
        doc.revision = Math.max(doc.revision, acknowledgement.revision)
        // Edits captured after an earlier failed upload must still be sent.
        doc.dirty = JSON.stringify(doc.map) !== JSON.stringify(sent.map)
      }
      delete doc.pending
    }
    // Persist downloads before applying native mutations. A crash can replay them.
    o.state.devices = response.devices
    o.state.cursor = response.cursor
    await o.save()
    for (const [id, adapter] of adapters) {
      this.assertCurrent()
      const doc = this.document(id)
      // Re-capture changes made while HTTP was in flight before applying downloads.
      const local = await adapter.capture()
      this.assertCurrent()
      const edited = editSyncMap(doc.map, doc.applied, local, o.state.deviceId)
      if (edited.clock !== doc.map.clock) { doc.map = edited; doc.dirty = true }
      doc.applied = local
      const values = readSyncMap(doc.map)
      doc.applyingRemovals = syncApplyRemovalIds(local, values)
      await o.save()
      await adapter.apply(values)
      this.assertCurrent()
      doc.applied = await adapter.capture()
      delete doc.applyingRemovals
      await o.save()
    }
    o.state.lastSuccess = Date.now()
    await o.save()
    return response.more || Object.entries(o.state.documents).some(([id, doc]) => adapters.has(id) && adapters.get(id)?.canUpload !== false && doc.dirty)
  }
}
