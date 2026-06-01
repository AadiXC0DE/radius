import { execFileSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import type { BrowserShellImportedTabsSnapshot } from '@shared/profiles/contracts'

import { copySqliteSnapshot } from './browser-sqlite.ts'
import { deriveChromiumMacSecret } from './chromium-secret-codec.ts'
import { getChromiumSafeStoragePasswordSync } from './chromium-safe-storage.ts'

const DIA_DATABASE_SALT_KEY = Buffer.from('iOe1Ue/XtonbieE/5m1nAgewvWQlePHRcKnoU10EyOM=', 'base64')
const DIA_GRDB_CANDIDATES = [
  '/Applications/Dia.app/Contents/Frameworks/GRDB.framework/Versions/A/GRDB',
  '/Applications/Dia.app/Contents/Frameworks/GRDB.framework/GRDB',
] as const
const PYTHON_CANDIDATES = ['/usr/bin/python3', '/opt/homebrew/bin/python3', 'python3'] as const

const DIA_SQLCIPHER_QUERY_SCRIPT = String.raw`
import ctypes
import json
import sys

payload = json.loads(sys.stdin.read())
lib = ctypes.CDLL(payload["libraryPath"])

sqlite3_p = ctypes.c_void_p
callback_t = ctypes.CFUNCTYPE(
    ctypes.c_int,
    ctypes.c_void_p,
    ctypes.c_int,
    ctypes.POINTER(ctypes.c_char_p),
    ctypes.POINTER(ctypes.c_char_p),
)

lib.sqlite3_open.argtypes = [ctypes.c_char_p, ctypes.POINTER(sqlite3_p)]
lib.sqlite3_open.restype = ctypes.c_int
lib.sqlite3_close.argtypes = [sqlite3_p]
lib.sqlite3_close.restype = ctypes.c_int
lib.sqlite3_key.argtypes = [sqlite3_p, ctypes.c_void_p, ctypes.c_int]
lib.sqlite3_key.restype = ctypes.c_int
lib.sqlite3_exec.argtypes = [
    sqlite3_p,
    ctypes.c_char_p,
    callback_t,
    ctypes.c_void_p,
    ctypes.POINTER(ctypes.c_char_p),
]
lib.sqlite3_exec.restype = ctypes.c_int

db = sqlite3_p()
rc = lib.sqlite3_open(payload["dbPath"].encode(), ctypes.byref(db))
if rc != 0:
    raise RuntimeError("sqlite_open_failed")

rows = []

def collect_row(_ctx, count, values, columns):
    row = {}
    for index in range(count):
        column = columns[index].decode() if columns[index] else ("column_%d" % index)
        row[column] = values[index].decode(errors="replace") if values[index] else None
    rows.append(row)
    return 0

try:
    key_spec = ("x'%s'" % payload["keyHex"]).encode()
    rc = lib.sqlite3_key(db, ctypes.c_char_p(key_spec), len(key_spec))
    if rc != 0:
        raise RuntimeError("sqlite_key_failed")

    callback = callback_t(collect_row)
    error = ctypes.c_char_p()
    rc = lib.sqlite3_exec(db, payload["sql"].encode(), callback, None, ctypes.byref(error))
    if rc != 0:
        message = error.value.decode(errors="replace") if error.value else "sqlite_exec_failed"
        raise RuntimeError(message)
finally:
    lib.sqlite3_close(db)

sys.stdout.write(json.dumps(rows))
`

const DIA_PINNED_TABS_SQL = `
  SELECT
    container.kind AS container_kind,
    tab_node."order" AS tab_order,
    tabs.id AS tab_id,
    web_contents.url AS url,
    web_contents.title AS title
  FROM nodes container
  JOIN nodes tab_node
    ON tab_node.parent_id = container.id
    AND tab_node.kind = 'tab'
    AND tab_node.deleted_at IS NULL
  JOIN tabs
    ON tabs.node_id = tab_node.id
  LEFT JOIN nodes content_pane_node
    ON content_pane_node.parent_id = tab_node.id
    AND content_pane_node.kind = 'content_pane'
    AND content_pane_node.deleted_at IS NULL
  LEFT JOIN content_panes
    ON content_panes.node_id = content_pane_node.id
  LEFT JOIN web_contents
    ON web_contents.content_pane_id = content_panes.id
  WHERE container.parent_id IS NULL
    AND container.deleted_at IS NULL
    AND container.kind IN ('favorites', 'pinned_container')
    AND length(web_contents.url) > 0
  ORDER BY
    CASE container.kind WHEN 'favorites' THEN 0 ELSE 1 END,
    container.id,
    tab_node."order",
    web_contents.id
`

let diaDatabaseRootKeyCache: Buffer | null | undefined

function valueAsString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function existingDiaGrdbPath(): string | null {
  return DIA_GRDB_CANDIDATES.find((candidate) => existsSync(candidate)) ?? null
}

function pythonCandidateExists(candidate: string): boolean {
  if (!candidate.startsWith('/')) return true
  return existsSync(candidate)
}

function readDiaDatabaseRootKey(): Buffer | null {
  if (diaDatabaseRootKeyCache !== undefined) return diaDatabaseRootKeyCache
  if (process.platform !== 'darwin') {
    diaDatabaseRootKeyCache = null
    return diaDatabaseRootKeyCache
  }

  try {
    const safeStoragePassword = getChromiumSafeStoragePasswordSync('dia')
    diaDatabaseRootKeyCache = safeStoragePassword
      ? deriveChromiumMacSecret(safeStoragePassword)
      : null
  } catch {
    diaDatabaseRootKeyCache = null
  }

  return diaDatabaseRootKeyCache
}

function deriveDiaDatabaseKey(databaseIdentifier: string): Buffer | null {
  const rootKey = readDiaDatabaseRootKey()
  if (!rootKey) return null

  const identifier = Buffer.from(databaseIdentifier, 'utf8')
  const salt = createHmac('sha256', DIA_DATABASE_SALT_KEY).update(identifier).digest()
  const pseudoRandomKey = createHmac('sha256', salt).update(rootKey).digest()
  return createHmac('sha256', pseudoRandomKey)
    .update(Buffer.concat([identifier, Buffer.from([1])]))
    .digest()
    .subarray(0, 32)
}

function queryDiaSqlcipherSnapshotRows(
  dbPath: string,
  databaseIdentifier: string,
  sql: string,
): Array<Record<string, unknown>> {
  const grdbPath = existingDiaGrdbPath()
  const databaseKey = deriveDiaDatabaseKey(databaseIdentifier)
  if (!grdbPath || !databaseKey) return []

  const snapshot = copySqliteSnapshot(dbPath)
  try {
    const input = JSON.stringify({
      dbPath: snapshot.path,
      keyHex: databaseKey.toString('hex'),
      libraryPath: grdbPath,
      sql,
    })

    let lastError: unknown = null
    for (const pythonPath of PYTHON_CANDIDATES) {
      if (!pythonCandidateExists(pythonPath)) continue
      try {
        const output = execFileSync(pythonPath, ['-c', DIA_SQLCIPHER_QUERY_SCRIPT], {
          input,
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
          timeout: 10_000,
        }).trim()
        return output ? JSON.parse(output) as Array<Record<string, unknown>> : []
      } catch (error) {
        lastError = error
      }
    }

    if (lastError) return []
    return []
  } finally {
    snapshot.cleanup()
  }
}

export function readDiaEncryptedPinnedTabsSnapshot(
  userDataPath: string,
  profileDirectoryName: string,
): BrowserShellImportedTabsSnapshot | null {
  const tabsDbPath = join(userDataPath, profileDirectoryName, 'tabs.db')
  if (!existsSync(tabsDbPath)) return null

  const rows = queryDiaSqlcipherSnapshotRows(
    tabsDbPath,
    `profile/${profileDirectoryName}/tabs`,
    DIA_PINNED_TABS_SQL,
  )
  const seenUrls = new Set<string>()
  const tabs: BrowserShellImportedTabsSnapshot['tabs'] = []

  for (const row of rows) {
    const url = valueAsString(row.url)
    if (!url || seenUrls.has(url)) continue
    seenUrls.add(url)

    const title = valueAsString(row.title)
    const sourceId = valueAsString(row.tab_id)
    tabs.push({
      url,
      ...(title ? { title } : {}),
      ...(sourceId ? { sourceId } : {}),
      pinned: true,
    })
  }

  return tabs.length > 0
    ? {
        version: 1,
        tabs,
        groups: [],
        activeTabIndex: null,
      }
    : null
}
