import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { constants, promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BUNDLE_ID = 'com.inspector.radiusbrowser'
const MAX_BYTES = 64 * 1024

export interface RestartExitProof {
  targetBundlePath: string
  updateBundlePath: string
  bundleIdentifier: string
  version: string
  useUpdateBundleName: boolean
  launchAfterInstallation: boolean
  device: string
  inode: string
  fingerprint: string
}

export type RestartExitProofReader = (version: string, signal: AbortSignal) => Promise<RestartExitProof | null>

function sameRequest(a: RestartExitProof, b: RestartExitProof): boolean {
  return a.targetBundlePath === b.targetBundlePath && a.updateBundlePath === b.updateBundlePath
    && a.bundleIdentifier === b.bundleIdentifier && a.version === b.version
    && a.useUpdateBundleName === b.useUpdateBundleName
}

function positiveTransition(a: RestartExitProof, b: RestartExitProof | null): b is RestartExitProof {
  return b !== null && !a.launchAfterInstallation && b.launchAfterInstallation
    && sameRequest(a, b) && a.device === b.device && a.inode !== b.inode
    && a.fingerprint !== b.fingerprint
}

/** Read-only, fail-closed observer. This never verifies or installs a package:
 * the existing SDK/Squirrel chain remains the integrity and installation owner.
 * Missing a baseline (e.g. late native staging) means ordinary SDK quit only. */
export class UpdateRestartExitGuard {
  private generation = 0
  private active = false
  private handoff = false
  private released = false
  private verifying = false
  private verifyAgain = false
  private verifyDeadline = 0
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private version: string | undefined
  private baseline: RestartExitProof | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private reads = new Set<AbortController>()
  private readonly readMs: number
  private readonly exitMs: number
  private readonly verifyMs: number

  constructor(private readonly ports: {
    readProof: RestartExitProofReader
    requestQuit(): void
    forceExit(): void
    verificationFailed(): void
    /** Shorter values support deterministic unit tests; production caps remain. */
    readTimeoutMs?: number
    exitTimeoutMs?: number
    verificationTimeoutMs?: number
  }) {
    const bounded = (value: number | undefined, max: number) =>
      value !== undefined && Number.isFinite(value) ? Math.max(1, Math.min(max, value)) : max
    this.exitMs = bounded(ports.exitTimeoutMs, 5_000)
    this.readMs = Math.min(bounded(ports.readTimeoutMs, 500), this.exitMs)
    this.verifyMs = bounded(ports.verificationTimeoutMs, 5_000)
  }

  /** Await before invoking SDK install. An already-true request is never proof. */
  async arm(targetVersion: string | undefined): Promise<void> {
    this.disarm()
    this.active = true
    this.version = targetVersion
    const generation = this.generation
    if (!targetVersion) return
    const proof = await this.read(generation)
    if (generation === this.generation && proof && !proof.launchAfterInstallation
      && proof.version === targetVersion && proof.bundleIdentifier === BUNDLE_ID) this.baseline = proof
  }

  /** Intent only: native before-quit-for-update precedes the relaunch-state write. */
  noteNativeHandoff(): void { if (this.active) this.handoff = true }

  /** Call before ordinary quit lifecycle handlers; return immediately when true. */
  beforeQuit(event: { preventDefault(): void }): boolean {
    if (!this.active || this.released) return false
    if (!this.handoff) { event.preventDefault(); return true }
    if (!this.baseline) return false
    event.preventDefault()
    if (!this.verifying) {
      if (!this.verifyDeadline) this.verifyDeadline = Date.now() + this.verifyMs
      clearTimeout(this.retryTimer)
      this.verifying = true
      void this.verifyAndRelease(this.generation, this.baseline)
    } else this.verifyAgain = true
    return true
  }

  disarm(): void {
    ++this.generation
    this.active = false
    this.handoff = false
    this.released = false
    this.verifying = false
    this.verifyAgain = false
    this.verifyDeadline = 0
    clearTimeout(this.retryTimer)
    this.retryTimer = undefined
    this.baseline = null
    this.version = undefined
    clearTimeout(this.timer)
    this.timer = undefined
    for (const read of this.reads) read.abort()
    this.reads.clear()
  }

  private async read(generation: number, timeoutMs = this.readMs): Promise<RestartExitProof | null> {
    if (!this.version || generation !== this.generation) return null
    const version = this.version
    const controller = new AbortController()
    this.reads.add(controller)
    let timer: ReturnType<typeof setTimeout> | undefined
    let aborted: (() => void) | undefined
    try {
      return await Promise.race([
        Promise.resolve().then(() => controller.signal.aborted ? null : this.ports.readProof(version, controller.signal)),
        new Promise<null>(resolve => {
          aborted = () => resolve(null)
          controller.signal.addEventListener('abort', aborted, { once: true })
          timer = setTimeout(() => controller.abort(), timeoutMs)
        }),
      ])
    } catch { return null }
    finally {
      clearTimeout(timer)
      if (aborted) controller.signal.removeEventListener('abort', aborted)
      this.reads.delete(controller)
    }
  }

  private async verifyAndRelease(generation: number, baseline: RestartExitProof): Promise<void> {
    this.verifyAgain = false
    const proof = await this.read(generation, Math.max(1, Math.min(this.readMs, this.verifyDeadline - Date.now())))
    if (generation !== this.generation || !this.active) return
    this.verifying = false
    if (!positiveTransition(baseline, proof)) {
      // Native terminate may fire only once. Retry transient I/O failures and
      // the pre-write race autonomously; never turn a missing proof into yes.
      const remaining = this.verifyDeadline - Date.now()
      if (remaining <= 0) {
        this.disarm()
        this.ports.verificationFailed()
        return
      }
      this.retryTimer = setTimeout(() => {
        this.retryTimer = undefined
        if (generation !== this.generation || !this.active || this.released) return
        this.verifying = true
        void this.verifyAndRelease(generation, baseline)
      }, this.verifyAgain ? 0 : Math.min(100, this.readMs, remaining))
      return
    }
    clearTimeout(this.retryTimer)
    this.released = true
    // Never re-enter Electron's cancelled before-quit callback in a microtask.
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (generation !== this.generation || !this.active) return
      this.timer = setTimeout(() => {
        this.timer = undefined
        void this.revalidateAndExit(generation, baseline, proof)
      }, Math.max(0, this.exitMs - this.readMs))
      try { this.ports.requestQuit() } catch { this.disarm() }
    }, 0)
  }

  private async revalidateAndExit(generation: number, baseline: RestartExitProof, verified: RestartExitProof): Promise<void> {
    const latest = await this.read(generation)
    if (generation !== this.generation || !this.active || !positiveTransition(baseline, latest)) return
    if (latest.inode !== verified.inode || latest.device !== verified.device
      || latest.fingerprint !== verified.fingerprint) return
    this.disarm()
    this.ports.forceExit()
  }
}

async function boundedFile(path: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const file = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const before = await file.stat({ bigint: true })
    if (!before.isFile() || before.size <= 0n || before.size > BigInt(MAX_BYTES)) throw new Error('Invalid proof file')
    const bytes = Buffer.alloc(Number(before.size) + 1)
    let length = 0
    while (length < bytes.length) {
      signal.throwIfAborted()
      const next = await file.read(bytes, length, bytes.length - length, length)
      if (!next.bytesRead) break
      length += next.bytesRead
    }
    const after = await file.stat({ bigint: true })
    const named = await fs.lstat(path, { bigint: true })
    signal.throwIfAborted()
    if (length !== Number(before.size) || named.isSymbolicLink() || named.dev !== before.dev || named.ino !== before.ino
      || after.size !== before.size || after.mtimeNs !== before.mtimeNs || after.ctimeNs !== before.ctimeNs) throw new Error('Proof changed during read')
    return { bytes: bytes.subarray(0, length), device: before.dev.toString(), inode: before.ino.toString() }
  } finally { await file.close() }
}

function plistJson(bytes: Buffer, signal: AbortSignal): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = execFile('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'],
      { signal, timeout: 400, maxBuffer: MAX_BYTES, encoding: 'utf8' }, (error, stdout) => {
        if (error) { reject(error); return }
        try { resolve(JSON.parse(stdout)) } catch (cause) { reject(cause) }
      })
    child.stdin?.on('error', reject)
    child.stdin?.end(bytes)
  })
}

/** targetBundlePath must name the running .app, not app.getAppPath() (app.asar).
 * No directory scans, state writes, cache clearing, or updater-private fields. */
export function createShipItProofReader(options: {
  targetBundlePath: string
  homeDirectory?: string
}): RestartExitProofReader {
  const statePath = join(options.homeDirectory ?? homedir(), 'Library', 'Caches', `${BUNDLE_ID}.ShipIt`, 'ShipItState.plist')
  return async (version, signal) => {
    try {
      if (!version || !options.targetBundlePath.endsWith('.app')) return null
      const target = await fs.realpath(options.targetBundlePath)
      const initial = await boundedFile(statePath, signal)
      const request = JSON.parse(initial.bytes.toString('utf8')) as Record<string, unknown>
      if (request.bundleIdentifier !== BUNDLE_ID || typeof request.launchAfterInstallation !== 'boolean'
        || typeof request.useUpdateBundleName !== 'boolean'
        || typeof request.targetBundleURL !== 'string' || typeof request.updateBundleURL !== 'string') return null
      const targetURL = new URL(request.targetBundleURL), updateURL = new URL(request.updateBundleURL)
      if (targetURL.protocol !== 'file:' || updateURL.protocol !== 'file:' || targetURL.host || updateURL.host
        || targetURL.search || targetURL.hash || updateURL.search || updateURL.hash) return null
      const requestTarget = await fs.realpath(fileURLToPath(targetURL))
      const update = await fs.realpath(fileURLToPath(updateURL))
      if (requestTarget !== target || update === target || !update.endsWith('.app')) return null
      const infoPath = join(update, 'Contents', 'Info.plist')
      if (await fs.realpath(infoPath) !== infoPath) return null
      const info = await boundedFile(infoPath, signal)
      const metadata = await plistJson(info.bytes, signal)
      if (metadata.CFBundleIdentifier !== BUNDLE_ID || metadata.CFBundleShortVersionString !== version) return null
      // Metadata I/O must not accidentally qualify a replaced request.
      const final = await boundedFile(statePath, signal)
      if (initial.device !== final.device || initial.inode !== final.inode || !initial.bytes.equals(final.bytes)) return null
      return { targetBundlePath: target, updateBundlePath: update, bundleIdentifier: BUNDLE_ID, version,
        useUpdateBundleName: request.useUpdateBundleName, launchAfterInstallation: request.launchAfterInstallation,
        device: initial.device, inode: initial.inode, fingerprint: createHash('sha256').update(initial.bytes).digest('hex') }
    } catch { return null }
  }
}
