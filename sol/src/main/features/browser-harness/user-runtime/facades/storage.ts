import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'

const INDEXEDDB_DEFAULT_SAMPLE_LIMIT = 10
const INDEXEDDB_MAX_SAMPLE_LIMIT = 50
const INDEXEDDB_MAX_FIELDS = 20
const STRING_PREVIEW_LIMIT = 500
const SENSITIVE_FIELD_PATTERN = /(password|passcode|token|secret|api[-_ ]?key|otp|auth|credential|session|cookie|csrf|bearer|jwt)/i
const SECRET_VALUE_PATTERN = /^(?:bearer\s+)?(?:sk-[a-z0-9_-]{20,}|xox[a-z]-[a-z0-9-]{20,}|gh[pousr]_[a-z0-9_]{20,}|eyJ[a-z0-9_-]{20,}\.[a-z0-9_-]{10,}\.[a-z0-9_-]{10,})$/i

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

function stringOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function clampLimit(value: unknown): number {
  const candidate = finiteNumber(value)
  if (candidate === null) return INDEXEDDB_DEFAULT_SAMPLE_LIMIT
  return Math.max(1, Math.min(Math.round(candidate), INDEXEDDB_MAX_SAMPLE_LIMIT))
}

function currentHttpOrigin(wc: WebContents): string {
  let parsed: URL
  try {
    parsed = new URL(wc.getURL())
  } catch (error) {
    throw new Error(`tab.storage.indexedDB requires a valid current tab URL: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('tab.storage.indexedDB is only available on http(s) pages.')
  }
  return parsed.origin
}

function resolveIndexedDbOrigin(wc: WebContents, input: JsonRecord): string {
  const current = currentHttpOrigin(wc)
  const requested = stringOrEmpty(input.origin)
  if (!requested) return current
  let parsed: URL
  try {
    parsed = new URL(requested)
  } catch (error) {
    throw new Error(`tab.storage.indexedDB origin must be a valid URL origin: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('tab.storage.indexedDB origin must be http(s).')
  }
  if (parsed.origin !== current) {
    throw new Error('tab.storage.indexedDB only allows the current tab origin; navigate or claim that site before reading its IndexedDB metadata.')
  }
  return parsed.origin
}

function requiredName(input: JsonRecord, field: string, label: string): string {
  const value = stringOrEmpty(input[field])
  if (!value) throw new Error(`${label} requires a non-empty ${field}.`)
  return value
}

function normalizeFields(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const field of value) {
    if (typeof field !== 'string') continue
    const trimmed = field.trim()
    if (!trimmed || out.includes(trimmed)) continue
    out.push(trimmed)
    if (out.length >= INDEXEDDB_MAX_FIELDS) break
  }
  return out
}

async function enableIndexedDb(wc: WebContents): Promise<void> {
  await getBrowserPageSession(wc).send('IndexedDB.enable', {}).catch(() => undefined)
}

async function sendIndexedDb(wc: WebContents, method: string, params: JsonRecord): Promise<unknown> {
  await enableIndexedDb(wc)
  return getBrowserPageSession(wc).send(method, params)
}

function remoteObjectValue(raw: unknown): unknown {
  const record = asRecord(raw)
  if ('value' in record) return record.value
  if (typeof record.unserializableValue === 'string') return record.unserializableValue
  if (typeof record.description === 'string') {
    return {
      type: typeof record.type === 'string' ? record.type : 'object',
      subtype: typeof record.subtype === 'string' ? record.subtype : undefined,
      description: record.description.slice(0, STRING_PREVIEW_LIMIT),
    }
  }
  return null
}

function sensitivePath(path: string): boolean {
  return SENSITIVE_FIELD_PATTERN.test(path)
}

function sensitiveStringValue(value: string): boolean {
  const trimmed = value.trim()
  if (SECRET_VALUE_PATTERN.test(trimmed)) return true
  return trimmed.length >= 80 && /^[a-z0-9+/_=-]+$/i.test(trimmed) && /[a-z]/i.test(trimmed) && /\d/.test(trimmed)
}

function previewString(value: string): JsonRecord {
  if (sensitiveStringValue(value)) return { type: 'string', redacted: true, charCount: value.length }
  return {
    type: 'string',
    charCount: value.length,
    preview: value.slice(0, STRING_PREVIEW_LIMIT),
  }
}

function summarizeValueShape(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return previewString(value)
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value !== 'object') return { type: typeof value }
  if (Array.isArray(value)) {
    return {
      type: 'array',
      length: value.length,
      sample: depth > 0 ? [] : value.slice(0, 5).map((item) => summarizeValueShape(item, depth + 1)),
    }
  }
  const record = value as JsonRecord
  const keys = Object.keys(record).slice(0, 50)
  return { type: 'object', keys }
}

function readFieldPath(value: unknown, field: string): unknown {
  let current = value
  for (const segment of field.split('.').map((part) => part.trim()).filter(Boolean)) {
    if (!current || typeof current !== 'object') return undefined
    current = (current as JsonRecord)[segment]
  }
  return current
}

function projectFields(value: unknown, fields: string[]): JsonRecord {
  const projected: JsonRecord = {}
  for (const field of fields) {
    if (sensitivePath(field)) {
      projected[field] = { redacted: true }
      continue
    }
    projected[field] = summarizeValueShape(readFieldPath(value, field))
  }
  return projected
}

function safeRemoteValue(raw: unknown, path: string): unknown {
  if (sensitivePath(path)) return { redacted: true }
  return summarizeValueShape(remoteObjectValue(raw))
}

function normalizeDatabaseDescription(raw: unknown, origin: string, databaseName: string): JsonRecord {
  const result = asRecord(raw)
  const database = asRecord(result.databaseWithObjectStores)
  const stores = Array.isArray(database.objectStores) ? database.objectStores : []
  return {
    origin,
    databaseName: typeof database.name === 'string' ? database.name : databaseName,
    version: database.version,
    objectStoreCount: stores.length,
    objectStores: stores.map((storeRaw) => {
      const store = asRecord(storeRaw)
      const indexes = Array.isArray(store.indexes) ? store.indexes : []
      return {
        name: store.name,
        keyPath: store.keyPath,
        autoIncrement: store.autoIncrement === true,
        indexCount: indexes.length,
        indexes: indexes.map((indexRaw) => {
          const index = asRecord(indexRaw)
          return {
            name: index.name,
            keyPath: index.keyPath,
            unique: index.unique === true,
            multiEntry: index.multiEntry === true,
          }
        }),
      }
    }),
  }
}

function normalizeDataEntries(raw: unknown, fields: string[]): JsonRecord[] {
  const result = asRecord(raw)
  const entries = Array.isArray(result.objectStoreDataEntries) ? result.objectStoreDataEntries : []
  return entries.map((entryRaw) => {
    const entry = asRecord(entryRaw)
    const value = remoteObjectValue(entry.value)
    return {
      key: safeRemoteValue(entry.key, 'key'),
      primaryKey: safeRemoteValue(entry.primaryKey, 'primaryKey'),
      value: fields.length > 0 ? projectFields(value, fields) : summarizeValueShape(value),
    }
  })
}

export function createBrowserRunStorageFacade(options: { wc: WebContents }): Record<string, unknown> {
  const { wc } = options
  const indexedDB = {
    listDatabases: async (input: unknown = {}) => {
      const record = asRecord(input)
      const origin = resolveIndexedDbOrigin(wc, record)
      const result = asRecord(await sendIndexedDb(wc, 'IndexedDB.requestDatabaseNames', { securityOrigin: origin }))
      const names = Array.isArray(result.databaseNames) ? result.databaseNames.filter((name): name is string => typeof name === 'string') : []
      return { origin, databaseNames: names, databaseCount: names.length }
    },
    describeDatabase: async (input: unknown = {}) => {
      const record = asRecord(input)
      const origin = resolveIndexedDbOrigin(wc, record)
      const databaseName = requiredName(record, 'databaseName', 'tab.storage.indexedDB.describeDatabase')
      const result = await sendIndexedDb(wc, 'IndexedDB.requestDatabase', { securityOrigin: origin, databaseName })
      return normalizeDatabaseDescription(result, origin, databaseName)
    },
    sampleStore: async (input: unknown = {}) => {
      const record = asRecord(input)
      const origin = resolveIndexedDbOrigin(wc, record)
      const databaseName = requiredName(record, 'databaseName', 'tab.storage.indexedDB.sampleStore')
      const objectStoreName = requiredName(record, 'objectStoreName', 'tab.storage.indexedDB.sampleStore')
      const indexName = stringOrEmpty(record.indexName)
      const skipCount = Math.max(0, Math.round(finiteNumber(record.skip) ?? finiteNumber(record.skipCount) ?? 0))
      const limit = clampLimit(record.limit)
      const fields = normalizeFields(record.fields)
      const params: JsonRecord = {
        securityOrigin: origin,
        databaseName,
        objectStoreName,
        skipCount,
        pageSize: limit,
      }
      if (indexName) params.indexName = indexName
      const result = await sendIndexedDb(wc, 'IndexedDB.requestData', params)
      const entries = normalizeDataEntries(result, fields)
      return {
        origin,
        databaseName,
        objectStoreName,
        ...(indexName ? { indexName } : {}),
        skipCount,
        limit,
        returnedCount: entries.length,
        fields,
        entries,
      }
    },
  }

  return { indexedDB }
}
