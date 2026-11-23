import { DIA_TAB_TREE_SQL, diaTabTreeFromRows, type DiaImportedTree } from '@inspector/profile-extractor'
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync } from 'node:fs'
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

lib.sqlite3_open_v2.argtypes = [ctypes.c_char_p, ctypes.POINTER(sqlite3_p), ctypes.c_int, ctypes.c_char_p]
lib.sqlite3_open_v2.restype = ctypes.c_int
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
rc = lib.sqlite3_open_v2(payload["dbPath"].encode(), ctypes.byref(db), 1, None)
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

export async function readDiaEncryptedTabTree(
  userDataPath: string,
  profileDirectoryName: string,
  rootKey?: Buffer,
): Promise<DiaImportedTree | null> {
  const tabsDbPath = join(userDataPath, profileDirectoryName, 'tabs.db')
  if (!existsSync(tabsDbPath)) return null
  const sourceKey = rootKey ?? await readDiaDatabaseRootKey()
  const databaseKey = deriveDiaDatabaseKey(sourceKey, `profile/${profileDirectoryName}/tabs`)
  if (!rootKey) sourceKey.fill(0)
  try {
    return diaTabTreeFromRows(await queryDiaSqlcipherSnapshotRows(tabsDbPath, databaseKey, DIA_TAB_TREE_SQL))
  } finally {
    databaseKey.fill(0)
  }
}

/** Compatibility entry point: now reads all source nodes, including pinned groups. */
export async function readDiaEncryptedPinnedTabsSnapshot(
  userDataPath: string,
  profileDirectoryName: string,
  rootKey?: Buffer,
): Promise<BrowserShellImportedTabsSnapshot | null> {
  return (await readDiaEncryptedTabTree(userDataPath, profileDirectoryName, rootKey))?.snapshot ?? null
}
