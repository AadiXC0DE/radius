import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'

const INDEXEDDB_DEFAULT_SAMPLE_LIMIT = 10
const INDEXEDDB_MAX_SAMPLE_LIMIT = 50
const INDEXEDDB_MAX_FIELDS = 20
const STRING_PREVIEW_LIMIT = 500
const SENSITIVE_FIELD_TOKENS = new Set([
  'auth',
  'authorization',
  'bearer',
  'cookie',
  'credential',
  'credentials',
  'csrf',
  'jwt',
  'otp',
  'passcode',
  'password',
  'secret',
  'session',
  'token',
])
const SENSITIVE_API_FIELD_TOKENS = new Set(['key', 'secret', 'token'])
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

function normalizeIndexedDbKey(value: unknown): JsonRecord {
  if (typeof value === 'string') return { type: 'string', string: value }
  if (typeof value === 'number' && Number.isFinite(value)) return { type: 'number', number: value }
  if (Array.isArray(value)) return { type: 'array', array: value.map(normalizeIndexedDbKey) }
  const record = asRecord(value)
  switch (record.type) {
    case 'string':
      if (typeof record.string === 'string') return { type: 'string', string: record.string }
      break
    case 'number': {
      const number = finiteNumber(record.number)
      if (number !== null) return { type: 'number', number }
      break
    }
    case 'date': {
      const date = finiteNumber(record.date)
      if (date !== null) return { type: 'date', date }
      break
    }
    case 'array':
      if (Array.isArray(record.array)) return { type: 'array', array: record.array.map(normalizeIndexedDbKey) }
      break
  }
  throw new Error('tab.storage.indexedDB key values must be strings, numbers, arrays, or CDP IndexedDB key objects.')
}

function normalizeIndexedDbKeyRange(value: unknown): JsonRecord {
  const record = asRecord(value)
  const out: JsonRecord = {}
  if ('lower' in record) out.lower = normalizeIndexedDbKey(record.lower)
  if ('upper' in record) out.upper = normalizeIndexedDbKey(record.upper)
  if (!('lower' in out) && !('upper' in out)) {
    throw new Error('tab.storage.indexedDB keyRange requires a lower or upper bound.')
  }
  out.lowerOpen = record.lowerOpen === true
  out.upperOpen = record.upperOpen === true
  return out
}

function exactIndexedDbKeyRange(value: unknown): JsonRecord {
  const key = normalizeIndexedDbKey(value)
  return { lower: key, upper: key, lowerOpen: false, upperOpen: false }
}

function buildIndexedDbKeyRange(input: JsonRecord): JsonRecord | null {
  if ('keyRange' in input) return normalizeIndexedDbKeyRange(input.keyRange)
  if ('key' in input) return exactIndexedDbKeyRange(input.key)
  return null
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

function remoteObjectId(raw: unknown): string | null {
  const record = asRecord(raw)
  return typeof record.objectId === 'string' ? record.objectId : null
}

function summarizeRemoteObject(raw: unknown): unknown {
  const record = asRecord(raw)
  if ('value' in record || typeof record.unserializableValue === 'string') {
    return summarizeValueShape(remoteObjectValue(raw))
  }
  const preview = asRecord(record.preview)
  const previewProperties = Array.isArray(preview.properties) ? preview.properties : []
  if (previewProperties.length > 0) {
    return {
      type: typeof record.type === 'string' ? record.type : 'object',
      subtype: typeof record.subtype === 'string' ? record.subtype : undefined,
      className: typeof record.className === 'string' ? record.className : undefined,
      keys: previewProperties
        .map((propertyRaw) => {
          const property = asRecord(propertyRaw)
          return typeof property.name === 'string' && !sensitivePath(property.name) ? property.name : null
        })
        .filter((name): name is string => Boolean(name))
        .slice(0, 50),
      overflow: preview.overflow === true,
    }
  }
  return summarizeValueShape(remoteObjectValue(raw))
}

function fieldPathTokens(path: string): string[] {
  return path
    .split(/[.[\]\s_-]+/)
    .flatMap((part) => part
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .split(/\s+/))
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
}

function sensitivePath(path: string): boolean {
  const tokens = fieldPathTokens(path)
  if (tokens.some((token) => SENSITIVE_FIELD_TOKENS.has(token))) return true
  return tokens.some((token, index) => token === 'api' && SENSITIVE_API_FIELD_TOKENS.has(tokens[index + 1] ?? ''))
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

function initializeProjectedFields(fields: string[]): { projected: JsonRecord, safeFields: string[] } {
  const projected: JsonRecord = {}
  const safeFields: string[] = []
  for (const field of fields) {
    if (sensitivePath(field)) {
      projected[field] = { redacted: true }
    } else {
      safeFields.push(field)
    }
  }
  return { projected, safeFields }
}

function mergeProjectedValues(base: JsonRecord, values: unknown, fields: string[]): JsonRecord {
  const record = asRecord(values)
  for (const field of fields) {
    base[field] = summarizeValueShape(record[field])
  }
  return base
}

async function projectRemoteObjectFields(wc: WebContents, raw: unknown, fields: string[]): Promise<JsonRecord> {
  const { projected, safeFields } = initializeProjectedFields(fields)
  if (safeFields.length === 0) return projected

  const objectId = remoteObjectId(raw)
  if (objectId) {
    const result = asRecord(await getBrowserPageSession(wc).send('Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: `function(fields) {
        const read = (root, path) => {
          let value = root;
          for (const segment of String(path).split('.').filter(Boolean)) {
            if (value == null || (typeof value !== 'object' && typeof value !== 'function')) return undefined;
            value = value[segment];
          }
          return value;
        };
        const out = {};
        for (const field of fields) out[field] = read(this, field);
        return out;
      }`,
      arguments: [{ value: safeFields }],
      returnByValue: true,
    }))
    const callResult = remoteObjectValue(result.result)
    return mergeProjectedValues(projected, callResult, safeFields)
  }

  return { ...projected, ...projectFields(remoteObjectValue(raw), safeFields) }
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

async function normalizeDataEntries(wc: WebContents, raw: unknown, fields: string[]): Promise<JsonRecord[]> {
  const result = asRecord(raw)
  const entries = Array.isArray(result.objectStoreDataEntries) ? result.objectStoreDataEntries : []
  return Promise.all(entries.map(async (entryRaw) => {
    const entry = asRecord(entryRaw)
    return {
      key: safeRemoteValue(entry.key, 'key'),
      primaryKey: safeRemoteValue(entry.primaryKey, 'primaryKey'),
      value: fields.length > 0 ? await projectRemoteObjectFields(wc, entry.value, fields) : summarizeRemoteObject(entry.value),
    }
  }))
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
      const keyRange = buildIndexedDbKeyRange(record)
      const params: JsonRecord = {
        securityOrigin: origin,
        databaseName,
        objectStoreName,
        skipCount,
        pageSize: limit,
      }
      if (indexName) params.indexName = indexName
      if (keyRange) params.keyRange = keyRange
      const result = await sendIndexedDb(wc, 'IndexedDB.requestData', params)
      const resultRecord = asRecord(result)
      const entries = await normalizeDataEntries(wc, result, fields)
      return {
        origin,
        databaseName,
        objectStoreName,
        ...(indexName ? { indexName } : {}),
        keyRangeApplied: Boolean(keyRange),
        skipCount,
        limit,
        hasMore: resultRecord.hasMore === true,
        returnedCount: entries.length,
        fields,
        entries,
      }
    },
  }

  return { indexedDB }
}
