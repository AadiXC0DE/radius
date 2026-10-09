import { execFile } from 'node:child_process'
import { opendir, realpath, stat, statfs } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import {
  SQLITE_DIAGNOSTIC_FILE,
  SQLITE_DIAGNOSTIC_MAX_FILES,
  SQLITE_DIAGNOSTIC_MAX_PROCESSES,
  type SqliteFileSnapshot,
  type SqliteProcessSnapshot,
  type SqliteStartupDiagnostics,
  type SqliteStartupSnapshot,
} from '@shared/chat/sqlite-startup-diagnostics.ts'

const SNAPSHOT_TIMEOUT_MS = 1500
type DatabaseRoot = { path: string; source: NonNullable<SqliteStartupSnapshot['rootSource']> }
type ProcessInfo = { parentPid: number; executable: string }

/** Executables are fixed OS tools; no shell, arguments, environments, or raw output enter telemetry. */
async function commandOutput(command: string, args: string[], signal: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, args, { signal, timeout: 650, killSignal: 'SIGKILL', maxBuffer: 512 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      // lsof exits 1 when there are no matching open files. Treat that as an empty observation.
      if (error && !(command === '/usr/sbin/lsof' && error.code === 1 && !error.killed && !stderr.trim())) resolve(null)
      else resolve(stdout)
    })
  })
}

/** lsof's machine format avoids whitespace splitting of paths. Only SQLite basenames survive. */
export function parseSqliteOpenFiles(output: string): Array<{ pid: number; path: string }> {
  const files: Array<{ pid: number; path: string }> = []
  let pid = 0
  for (const line of output.split('\n')) {
    if (/^p[0-9]+$/u.test(line)) pid = Number(line.slice(1))
    else if (pid > 0 && line.startsWith('n') && SQLITE_DIAGNOSTIC_FILE.test(basename(line.slice(1)))) {
      files.push({ pid, path: line.slice(1) })
    }
  }
  return files
}

export function parseProcessTable(output: string): Map<number, ProcessInfo> {
  const processes = new Map<number, ProcessInfo>()
  for (const line of output.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/u.exec(line)
    if (match) processes.set(Number(match[1]), { parentPid: Number(match[2]), executable: match[3] })
  }
  return processes
}

export function processOwner(pid: number, table: Map<number, ProcessInfo>, hostPid: number): SqliteProcessSnapshot['owner'] {
  const visited = new Set<number>()
  for (let depth = 0; pid > 0 && depth < 12 && !visited.has(pid); depth++) {
    if (pid === hostPid) return 'radius'
    visited.add(pid)
    const info = table.get(pid)
    if (!info) return 'unknown'
    if (/\/Radius\.app\//iu.test(info.executable)) return 'radius'
    if (/\/Codex\.app\//iu.test(info.executable)) return 'codex-desktop'
    if (/\/ChatGPT\.app\//iu.test(info.executable)) return 'chatgpt'
    pid = info.parentPid
  }
  return 'other'
}

function fileError(error: unknown): SqliteFileSnapshot['kind'] {
  const code = (error as NodeJS.ErrnoException)?.code
  return code === 'ENOENT' ? 'missing' : code === 'EACCES' || code === 'EPERM' ? 'denied' : 'unavailable'
}

async function fileMetadata(path: string): Promise<SqliteFileSnapshot> {
  try {
    const info = await stat(path)
    return {
      file: basename(path), kind: info.isFile() ? 'file' : info.isDirectory() ? 'directory' : 'other', bytes: info.size, mode: info.mode & 0o777,
      ...(process.getuid ? { ownedByCurrentUser: info.uid === process.getuid() } : {}),
      modifiedAgoMs: Math.max(0, Math.round(Date.now() - info.mtimeMs)),
    }
  } catch (error) { return { file: basename(path), kind: fileError(error) } }
}

async function directoryMetadata(root: string): Promise<Partial<SqliteStartupSnapshot>> {
  const metadata: Partial<SqliteStartupSnapshot> = {}
  const files: string[] = []
  await Promise.all([
    stat(root).then((info) => {
      metadata.rootKind = info.isDirectory() ? 'directory' : info.isFile() ? 'file' : 'other'
      metadata.rootMode = info.mode & 0o777
      if (process.getuid) metadata.rootOwnedByCurrentUser = info.uid === process.getuid()
    }, (error) => { metadata.rootKind = fileError(error) }),
    statfs(root).then((info) => {
      const available = info.bavail * info.bsize
      if (Number.isSafeInteger(available) && available >= 0) metadata.freeBytes = available
    }, () => {}),
    (async () => {
      try {
        const dir = await opendir(root)
        let seen = 0
        metadata.fileScan = 'ok'
        for await (const entry of dir) {
          if (SQLITE_DIAGNOSTIC_FILE.test(entry.name)) files.push(entry.name)
          if (++seen >= 256 || files.length >= SQLITE_DIAGNOSTIC_MAX_FILES) { metadata.fileScan = 'limited'; break }
        }
      } catch { metadata.fileScan = 'unavailable' }
      metadata.files = await Promise.all(files.map((file) => fileMetadata(join(root, file))))
    })(),
  ])
  return metadata
}

/** No database connections or writes: this observes file descriptors and filesystem metadata. */
export class CodexSqliteStartupDiagnostics {
  private readonly spawnedAt = Date.now()
  private root: DatabaseRoot
  private timer: ReturnType<typeof setTimeout> | undefined
  private slowSnapshot: Promise<SqliteStartupSnapshot> | undefined
  private readonly controllers = new Set<AbortController>()

  constructor(
    private readonly childPid: number,
    env: NodeJS.ProcessEnv,
    cwd = process.cwd(),
    private readonly runCommand = commandOutput,
  ) {
    this.root = {
      path: resolve(cwd, env.CODEX_SQLITE_HOME?.trim() || env.CODEX_HOME?.trim() || join(homedir(), '.codex')),
      source: env.CODEX_SQLITE_HOME?.trim() ? 'environment' : 'codex-home-fallback',
    }
    // Most healthy startups finish before this. One snapshot catches a pending five-second busy wait.
    this.timer = setTimeout(() => { this.slowSnapshot = this.snapshot('startup-wait') }, 2000)
    this.timer.unref()
  }

  initialized(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
  }

  stop(): void {
    this.initialized()
    for (const controller of this.controllers) controller.abort()
  }

  async failure(): Promise<SqliteStartupDiagnostics> {
    this.initialized()
    const snapshots = await Promise.all([...(this.slowSnapshot ? [this.slowSnapshot] : []), this.snapshot('failure')])
    return { childPid: this.childPid, hostPid: process.pid, snapshots }
  }

  private async snapshot(stage: SqliteStartupSnapshot['stage']): Promise<SqliteStartupSnapshot> {
    const started = Date.now()
    const base = { stage, atMs: Math.max(0, started - this.spawnedAt) }
    if (process.platform !== 'darwin') return { ...base, durationMs: 0, status: 'unsupported' }
    const controller = new AbortController()
    this.controllers.add(controller)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<SqliteStartupSnapshot>((resolve) => {
        timer = setTimeout(() => {
          controller.abort()
          resolve({ ...base, durationMs: Date.now() - started, status: 'timeout' })
        }, SNAPSHOT_TIMEOUT_MS)
      })
      const collect = this.collect(controller.signal).then(
        (data): SqliteStartupSnapshot => ({ ...base, ...data, durationMs: Date.now() - started, status: 'collected' }),
        (): SqliteStartupSnapshot => ({ ...base, durationMs: Date.now() - started, status: 'unavailable' }),
      )
      return await Promise.race([collect, timeout])
    } finally {
      if (timer) clearTimeout(timer)
      this.controllers.delete(controller)
    }
  }

  private async collect(signal: AbortSignal): Promise<Partial<SqliteStartupSnapshot>> {
    const [childFiles, processOutput] = await Promise.all([
      this.runCommand('/usr/sbin/lsof', ['-nP', '-w', '-Fpn', '-p', String(this.childPid)], signal),
      this.runCommand('/bin/ps', ['-axo', 'pid=,ppid=,comm='], signal),
    ])
    const observed = parseSqliteOpenFiles(childFiles ?? '').find((file) => file.pid === this.childPid)
    if (observed) this.root = { path: dirname(observed.path), source: 'child-open-file' }
    const root = { ...this.root, path: await realpath(this.root.path).catch(() => this.root.path) }
    if (signal.aborted) return {}
    const [metadata, openFiles] = await Promise.all([
      directoryMetadata(root.path),
      this.runCommand('/usr/sbin/lsof', ['-nP', '-w', '-Fpn', '+d', root.path], signal),
    ])
    const table = parseProcessTable(processOutput ?? '')
    const byPid = new Map<number, Set<string>>()
    // A system-wide lsof scan can exceed its deadline on a busy machine. Keep
    // descriptors already observed in the child, while marking the scan incomplete.
    for (const file of [...parseSqliteOpenFiles(childFiles ?? ''), ...parseSqliteOpenFiles(openFiles ?? '')]) {
      if (dirname(file.path) !== root.path) continue
      const files = byPid.get(file.pid) ?? new Set<string>()
      files.add(basename(file.path))
      byPid.set(file.pid, files)
    }
    const processes = [...byPid].sort(([a], [b]) => Number(b === this.childPid) - Number(a === this.childPid))
      .slice(0, SQLITE_DIAGNOSTIC_MAX_PROCESSES).map(([pid, files]): SqliteProcessSnapshot => ({
      pid, parentPid: table.get(pid)?.parentPid ?? 0, owner: processOwner(pid, table, process.pid),
      currentChild: pid === this.childPid, files: [...files].slice(0, SQLITE_DIAGNOSTIC_MAX_FILES),
    }))
    return { ...metadata, rootSource: root.source, processScan: openFiles === null || processOutput === null || metadata.rootKind !== 'directory' ? 'unavailable' : 'ok', matchingProcessCount: byPid.size, processes }
  }
}
