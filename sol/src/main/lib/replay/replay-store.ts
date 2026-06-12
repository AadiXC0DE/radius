// Fixture storage and manifest management for the replay subsystem.
//
// Layout on disk:
//
//   <fixturesRoot>/<scenario>/
//     manifest.json            — ordered list of ReplayManifestEntry
//     openai/<fingerprint>.jsonl  — per-request response stream
//     anthropic/<fingerprint>.jsonl
//
// Each *.jsonl file starts with a `{"kind":"head", ...}` record, has
// any number of `{"t":..., "b64":...}` chunk records, and ends with a
// `{"kind":"foot", ...}` record. We stream-write while recording and
// stream-read while replaying so we don't materialize large bodies.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'

import type {
  ReplayManifest,
  ReplayManifestEntry,
  ReplayProvider,
  ReplayResponseChunk,
  ReplayResponseFooter,
  ReplayResponseHead,
  ReplayScenarioInfo,
  ReplayTransport,
  ReplayWebSocketClose,
  ReplayWebSocketHead,
  ReplayWebSocketMessage,
} from '@shared/replay/contracts'
import { encodeUtf8, writeJsonAtomic } from '../encoding/safe-utf8.ts'

const LOG = '[browser-shell:replay-store]'

export class ReplayStore {
  private readonly fixturesRoot: string

  constructor(fixturesRoot: string) {
    this.fixturesRoot = fixturesRoot
  }

  getRoot(): string {
    return this.fixturesRoot
  }

  scenarioDir(scenario: string): string {
    return join(this.fixturesRoot, scenario)
  }

  manifestPath(scenario: string): string {
    return join(this.scenarioDir(scenario), 'manifest.json')
  }

  responsePath(scenario: string, provider: ReplayProvider, fingerprint: string): string {
    return join(this.scenarioDir(scenario), provider, `${fingerprint}.jsonl`)
  }

  ensureScenarioDir(scenario: string): void {
    const dir = this.scenarioDir(scenario)
    mkdirSync(dir, { recursive: true })
    mkdirSync(join(dir, 'openai'), { recursive: true })
    mkdirSync(join(dir, 'anthropic'), { recursive: true })
  }

  hasScenario(scenario: string): boolean {
    return existsSync(this.manifestPath(scenario))
  }

  loadManifest(scenario: string): ReplayManifest | null {
    const path = this.manifestPath(scenario)
    if (!existsSync(path)) return null
    try {
      const raw = readFileSync(path, 'utf-8')
      const parsed = JSON.parse(raw) as ReplayManifest
      if (parsed.version !== 1) {
        console.warn(`${LOG} unsupported manifest version: ${parsed.version}`)
        return null
      }
      return parsed
    } catch (err) {
      console.warn(`${LOG} failed to read manifest at ${path}:`, err)
      return null
    }
  }

  saveManifest(manifest: ReplayManifest): void {
    this.ensureScenarioDir(manifest.scenario)
    const path = this.manifestPath(manifest.scenario)
    writeJsonAtomic(path, manifest, { space: 2, trailingNewline: false })
  }

  listScenarios(): ReplayScenarioInfo[] {
    if (!existsSync(this.fixturesRoot)) return []
    const out: ReplayScenarioInfo[] = []
    for (const entry of readdirSync(this.fixturesRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const manifest = this.loadManifest(entry.name)
      if (!manifest) continue
      const providers = Array.from(new Set(manifest.entries.map((e) => e.provider)))
      const recordedAt = manifest.entries.length > 0
        ? Math.min(...manifest.entries.map((e) => e.recordedAt))
        : null
      out.push({
        name: manifest.scenario,
        fixtureCount: manifest.entries.length,
        providers,
        recordedAt,
      })
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }
}

/** Opens a response file for writing. Creates parent dirs as needed. */
export async function openResponseWriter(
  store: ReplayStore,
  scenario: string,
  provider: ReplayProvider,
  fingerprint: string,
): Promise<ResponseWriter> {
  const path = store.responsePath(scenario, provider, fingerprint)
  mkdirSync(dirname(path), { recursive: true })
  const fh = await open(path, 'w')
  return new ResponseWriter(fh, path)
}

export class ResponseWriter {
  private firstChunkAt: number | null = null
  private bytesWritten = 0
  private readonly fh: FileHandle
  readonly path: string

  constructor(fh: FileHandle, path: string) {
    this.fh = fh
    this.path = path
  }

  async writeHead(head: ReplayResponseHead): Promise<void> {
    await this.fh.write(encodeUtf8(`${JSON.stringify(head)}\n`))
  }

  async writeChunk(bytes: Uint8Array): Promise<void> {
    if (this.firstChunkAt === null) this.firstChunkAt = Date.now()
    const t = Date.now() - this.firstChunkAt
    const chunk: ReplayResponseChunk = { kind: 'chunk', t, b64: Buffer.from(bytes).toString('base64') }
    await this.fh.write(encodeUtf8(`${JSON.stringify(chunk)}\n`))
    this.bytesWritten += bytes.byteLength
  }

  async finish(): Promise<{ totalMs: number; bytesWritten: number }> {
    const totalMs = this.firstChunkAt === null ? 0 : Date.now() - this.firstChunkAt
    const foot: ReplayResponseFooter = { kind: 'foot', totalMs }
    await this.fh.write(encodeUtf8(`${JSON.stringify(foot)}\n`))
    await this.fh.close()
    return { totalMs, bytesWritten: this.bytesWritten }
  }

  async abort(): Promise<void> {
    try {
      await this.fh.close()
    } catch {
      /* already closed */
    }
  }
}

export async function writeResponseRecords(
  store: ReplayStore,
  scenario: string,
  provider: ReplayProvider,
  fingerprint: string,
  records: ReplayResponseRecord[],
): Promise<{ path: string; bytesWritten: number }> {
  const path = store.responsePath(scenario, provider, fingerprint)
  mkdirSync(dirname(path), { recursive: true })
  const body = records.map((record) => JSON.stringify(record)).join('\n') + '\n'
  const encoded = encodeUtf8(body)
  writeFileSync(path, encoded)
  return { path, bytesWritten: encoded.byteLength }
}

/**
 * Reads a response file and yields its records in order. The first
 * record is always a `head`, subsequent records are chunks, and the
 * last record is a `foot`. Callers should switch on `kind` for head
 * and foot, and treat anything else as a chunk.
 */
export type ReplayResponseRecord =
  | ReplayResponseHead
  | ReplayResponseChunk
  | ReplayResponseFooter
  | ReplayWebSocketHead
  | ReplayWebSocketMessage
  | ReplayWebSocketClose

export function readResponseRecords(path: string): ReplayResponseRecord[] {
  const raw = readFileSync(path, 'utf-8')
  const out: ReplayResponseRecord[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      out.push(JSON.parse(line) as ReplayResponseRecord)
    } catch (err) {
      console.warn(`${LOG} corrupt response record in ${path}:`, err)
    }
  }
  return out
}

export function pickManifestEntryByFingerprint(
  manifest: ReplayManifest,
  provider: ReplayProvider,
  fingerprint: string,
  transport?: ReplayTransport,
): ReplayManifestEntry | null {
  for (const entry of manifest.entries) {
    if (transport && entryTransport(entry) !== transport) continue
    if (entry.provider === provider && entry.fingerprint === fingerprint) return entry
  }
  return null
}

export function pickManifestEntryByOrder(
  manifest: ReplayManifest,
  provider: ReplayProvider,
  consumed: Set<number>,
  transport?: ReplayTransport,
): ReplayManifestEntry | null {
  for (const entry of manifest.entries) {
    if (entry.provider !== provider) continue
    if (transport && entryTransport(entry) !== transport) continue
    if (consumed.has(entry.index)) continue
    return entry
  }
  return null
}

export function entryTransport(entry: ReplayManifestEntry): ReplayTransport {
  return entry.transport ?? 'http'
}

export function describeResponseFile(path: string, scenarioRoot: string): string {
  return relative(resolve(scenarioRoot), resolve(path))
}

export function statResponseSize(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}
