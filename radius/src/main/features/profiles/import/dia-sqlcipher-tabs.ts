import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { BrowserShellImportedTabsSnapshot } from '@shared/profiles/contracts'

import { deriveChromiumMacSecret } from './chromium-secret-codec.ts'
import { getChromiumSafeStoragePassword } from './chromium-safe-storage.ts'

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

const DIA_GROUP_TABS_SQL = `
  SELECT
    tab_groups.id AS group_id,
    tab_groups.title AS group_title,
    tab_groups.creation_date AS group_creation_date,
    group_node.id AS group_node_id,
    group_node."order" AS group_order,
    tab_node."order" AS tab_order,
    tabs.id AS tab_id,
    web_contents.url AS url,
    web_contents.title AS title
  FROM tab_groups
  JOIN nodes group_node
    ON group_node.id = tab_groups.node_id
    AND group_node.kind = 'group'
    AND group_node.deleted_at IS NULL
  JOIN nodes window_node
    ON window_node.id = group_node.parent_id
    AND window_node.kind = 'window'
    AND window_node.deleted_at IS NULL
  JOIN nodes tab_node
    ON tab_node.parent_id = group_node.id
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
  WHERE length(web_contents.url) > 0
  ORDER BY
    window_node."order",
    group_node."order",
    tab_node."order",
    web_contents.id
`

function valueAsString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function isImportableRestoredUrl(value: string): boolean {
  const url = value.trim()
  if (!url || url === 'about:blank' || url === 'about:srcdoc') return false

  try {
    const parsed = new URL(url)
    return ['http:', 'https:', 'file:'].includes(parsed.protocol)
  } catch {
    return false
  }
}

function diaEncryptedGroupId(value: string): string {
  const normalized = value.replace(/[^A-Za-z0-9_.:-]+/g, '-').replace(/^-+|-+$/g, '')
  return `dia-${normalized || 'group'}`
}

function diaDateToUnixMs(value: unknown): number | null {
  const text = valueAsString(value)
  if (!text) return null
  const normalized = text.includes('T') ? text : text.replace(' ', 'T')
  const withZone = /(?:Z|[+-]\d\d:?\d\d)$/.test(normalized) ? normalized : `${normalized}Z`
  const parsed = Date.parse(withZone)
  return Number.isFinite(parsed) ? parsed : null
}

function existingDiaGrdbPath(): string | null {
  return DIA_GRDB_CANDIDATES.find((candidate) => existsSync(candidate)) ?? null
}

function pythonCandidateExists(candidate: string): boolean {
  if (!candidate.startsWith('/')) return true
  return existsSync(candidate)
}

async function readDiaDatabaseRootKey(): Promise<Buffer> {
  if (process.platform !== 'darwin') {
    throw new Error('Dia encrypted tab import is only available on macOS.')
  }

  return deriveChromiumMacSecret(await getChromiumSafeStoragePassword('dia'))
}

function deriveDiaDatabaseKey(rootKey: Buffer, databaseIdentifier: string): Buffer {
  const identifier = Buffer.from(databaseIdentifier, 'utf8')
  const salt = createHmac('sha256', DIA_DATABASE_SALT_KEY).update(identifier).digest()
  const pseudoRandomKey = createHmac('sha256', salt).update(rootKey).digest()
  return createHmac('sha256', pseudoRandomKey)
    .update(Buffer.concat([identifier, Buffer.from([1])]))
    .digest()
    .subarray(0, 32)
}

function runDiaSqlcipherQuery(pythonPath: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonPath, ['-c', DIA_SQLCIPHER_QUERY_SCRIPT], {
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 10_000,
    })
    const stdoutChunks: Buffer[] = []
    let stdoutLength = 0
    let settled = false

    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve(Buffer.concat(stdoutChunks).toString('utf8').trim())
    }

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutLength += chunk.length
      if (stdoutLength > 64 * 1024 * 1024) {
        child.kill()
        finish(new Error('Dia encrypted tab query produced too much output.'))
        return
      }
      stdoutChunks.push(chunk)
    })
    child.stderr.resume()
    child.on('error', (error) => finish(error))
    child.on('close', (code, signal) => {
      if (code === 0) finish()
      else finish(new Error(`Dia encrypted tab query failed (${signal ?? code ?? 'unknown'}).`))
    })
    child.stdin.on('error', (error) => finish(error))
    child.stdin.end(input)
  })
}

async function copyDiaSqliteSnapshot(sourcePath: string): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'radius-dia-import-'))
  const targetPath = join(dir, 'tabs.db')
  await copyFile(sourcePath, targetPath)
  for (const suffix of ['-wal', '-shm']) {
    try {
      await copyFile(`${sourcePath}${suffix}`, `${targetPath}${suffix}`)
    } catch {
      // Sidecars can rotate or be absent while Dia is running.
    }
  }
  return {
    path: targetPath,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}

async function queryDiaSqlcipherSnapshotRows(
  dbPath: string,
  databaseKey: Buffer,
  sql: string,
): Promise<Array<Record<string, unknown>>> {
  const grdbPath = existingDiaGrdbPath()
  if (!grdbPath) {
    throw new Error('Dia SQLCipher support library is unavailable.')
  }

  const input = JSON.stringify({
    dbPath,
    keyHex: databaseKey.toString('hex'),
    libraryPath: grdbPath,
    sql,
  })

  let lastError: unknown = null
  for (const pythonPath of PYTHON_CANDIDATES) {
    if (!pythonCandidateExists(pythonPath)) continue
    try {
      const output = await runDiaSqlcipherQuery(pythonPath, input)
      return output ? JSON.parse(output) as Array<Record<string, unknown>> : []
    } catch (error) {
      lastError = error
    }
  }

  if (lastError instanceof Error) throw lastError
  if (lastError) throw new Error(String(lastError))
  throw new Error('No supported Python runtime was found for Dia encrypted tab import.')
}

export async function readDiaEncryptedPinnedTabsSnapshot(
  userDataPath: string,
  profileDirectoryName: string,
): Promise<BrowserShellImportedTabsSnapshot | null> {
  const tabsDbPath = join(userDataPath, profileDirectoryName, 'tabs.db')
  if (!existsSync(tabsDbPath)) return null
  const databaseIdentifier = `profile/${profileDirectoryName}/tabs`
  const databaseKey = deriveDiaDatabaseKey(await readDiaDatabaseRootKey(), databaseIdentifier)
  const snapshot = await copyDiaSqliteSnapshot(tabsDbPath)
  let pinnedRows: Array<Record<string, unknown>>
  let groupRows: Array<Record<string, unknown>>
  try {
    [pinnedRows, groupRows] = await Promise.all([
      queryDiaSqlcipherSnapshotRows(snapshot.path, databaseKey, DIA_PINNED_TABS_SQL),
      queryDiaSqlcipherSnapshotRows(snapshot.path, databaseKey, DIA_GROUP_TABS_SQL),
    ])
  } finally {
    await snapshot.cleanup()
  }
  const seenUrls = new Set<string>()
  const tabs: BrowserShellImportedTabsSnapshot['tabs'] = []

  for (const row of pinnedRows) {
    const url = valueAsString(row.url)
    if (!url || !isImportableRestoredUrl(url) || seenUrls.has(url)) continue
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

  const groupsById = new Map<string, { name: string; createdAt: number; tabIndexes: number[] }>()
  const seenGroupTabs = new Set<string>()

  for (const row of groupRows) {
    const rawGroupId = valueAsString(row.group_id) ?? valueAsString(row.group_node_id)
    const url = valueAsString(row.url)
    if (!rawGroupId || !url || !isImportableRestoredUrl(url)) continue

    const groupId = diaEncryptedGroupId(rawGroupId)
    const sourceId = valueAsString(row.tab_id)
    const tabKey = `${groupId}\0${sourceId ?? valueAsString(row.tab_order) ?? url}`
    if (seenGroupTabs.has(tabKey)) continue
    seenGroupTabs.add(tabKey)

    const existingGroup = groupsById.get(groupId)
    const group = existingGroup ?? {
      name: valueAsString(row.group_title) ?? `Dia Group ${groupsById.size + 1}`,
      createdAt: diaDateToUnixMs(row.group_creation_date) ?? Date.now(),
      tabIndexes: [],
    }
    if (!existingGroup) groupsById.set(groupId, group)

    const title = valueAsString(row.title)
    const tabIndex = tabs.length
    tabs.push({
      url,
      ...(title ? { title } : {}),
      ...(sourceId ? { sourceId } : {}),
      groupId,
    })
    group.tabIndexes.push(tabIndex)
  }

  const groups = [...groupsById.entries()].map(([id, group]) => ({
    id,
    name: group.name,
    collapsed: false,
    createdAt: group.createdAt,
    tabIndexes: group.tabIndexes,
  }))

  return tabs.length > 0 || groups.length > 0
    ? {
        version: 1,
        tabs,
        groups,
        activeTabIndex: null,
      }
    : null
}
