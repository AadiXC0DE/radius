import { firstTurnPhaseTimer } from '@main/lib/agent-runtime/first-turn-timing.ts'
import { randomUUID } from 'node:crypto'
import { addAbortListener, EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'

import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'
import {
  ensureAgentRuntimeExecutable,
  resolveAgentRuntimeInstallMetadata,
  type AgentRuntimeInstallMetadata,
  type AgentRuntimeInstallerOptions,
  type DownloadableAgentRuntimeId,
} from './binary-installer.ts'

const STARTUP_AGENT_RUNTIME_IDS = ['codex', 'claude-code'] as const
export const DOWNLOADABLE_AGENT_RUNTIME_IDS = [...STARTUP_AGENT_RUNTIME_IDS, 'antigravity'] as const
export const AGENT_RUNTIME_PREFETCH_GRACE_MS = 30 * 24 * 60 * 60 * 1000
export const AGENT_RUNTIME_PREVIOUS_VERSIONS_TO_KEEP = 1

export type AgentRuntimeRetention = 'prefetched' | 'retained' | 'evicted'
export type AgentRuntimeProvisioningPhase =
  | 'checking'
  | 'installing'
  | 'ready'
  | 'evicted'
  | 'skipped'
  | 'error'

export interface AgentRuntimeRetentionRecord {
  retention: AgentRuntimeRetention
  firstProvisionedAt?: number
  lastProvisionedAt?: number
  lastUsedAt?: number
  evictedAt?: number
}

interface AgentRuntimeProvisioningState {
  schemaVersion: 1
  agents: Partial<Record<DownloadableAgentRuntimeId, AgentRuntimeRetentionRecord>>
}

export interface AgentRuntimeProvisioningStatus {
  agentId: DownloadableAgentRuntimeId
  phase: AgentRuntimeProvisioningPhase
  trigger: 'startup' | 'explicit-use'
  version?: string
  target?: string
  executablePath?: string
  message?: string
}

type AgentRuntimeProvisionerEvents = {
  change: [status: AgentRuntimeProvisioningStatus]
}

type InstallerContext = Omit<AgentRuntimeInstallerOptions, 'agentId' | 'fetchImpl'>

export interface AgentRuntimeProvisionerOptions {
  installerContext?: InstallerContext
  now?: () => number
  prefetchGraceMs?: number
  previousVersionsToKeep?: number
  ensureRuntime?: (options: AgentRuntimeInstallerOptions) => Promise<string>
  resolveMetadata?: (options: AgentRuntimeInstallerOptions) => AgentRuntimeInstallMetadata
}

function emptyState(): AgentRuntimeProvisioningState {
  return { schemaVersion: 1, agents: {} }
}

function isRetention(value: unknown): value is AgentRuntimeRetention {
  return value === 'prefetched' || value === 'retained' || value === 'evicted'
}

function optionalTimestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function parseState(value: unknown): AgentRuntimeProvisioningState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyState()
  const root = value as Record<string, unknown>
  if (root.schemaVersion !== 1 || !root.agents || typeof root.agents !== 'object' || Array.isArray(root.agents)) {
    return emptyState()
  }
  const agents: AgentRuntimeProvisioningState['agents'] = {}
  for (const agentId of DOWNLOADABLE_AGENT_RUNTIME_IDS) {
    const raw = (root.agents as Record<string, unknown>)[agentId]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const record = raw as Record<string, unknown>
    if (!isRetention(record.retention)) continue
    agents[agentId] = {
      retention: record.retention,
      ...(optionalTimestamp(record.firstProvisionedAt) === undefined
        ? {}
        : { firstProvisionedAt: optionalTimestamp(record.firstProvisionedAt) }),
      ...(optionalTimestamp(record.lastProvisionedAt) === undefined
        ? {}
        : { lastProvisionedAt: optionalTimestamp(record.lastProvisionedAt) }),
      ...(optionalTimestamp(record.lastUsedAt) === undefined
        ? {}
        : { lastUsedAt: optionalTimestamp(record.lastUsedAt) }),
      ...(optionalTimestamp(record.evictedAt) === undefined
        ? {}
        : { evictedAt: optionalTimestamp(record.evictedAt) }),
    }
  }
  return { schemaVersion: 1, agents }
}

async function readState(runtimeRoot: string): Promise<AgentRuntimeProvisioningState> {
  try {
    return parseState(JSON.parse(await readFile(path.join(runtimeRoot, '.radius-provisioning.json'), 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[agent-runtime] ignoring invalid provisioning state', error)
    }
    return emptyState()
  }
}

async function writeState(runtimeRoot: string, state: AgentRuntimeProvisioningState): Promise<void> {
  await mkdir(runtimeRoot, { recursive: true })
  const statePath = path.join(runtimeRoot, '.radius-provisioning.json')
  const temporaryPath = path.join(
    runtimeRoot,
    `.radius-provisioning-${process.pid}-${randomUUID()}.tmp`,
  )
  await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
  await rename(temporaryPath, statePath)
}

function downloadableAgentIdForProvider(
  provider: BrowserShellRuntimeProvider,
): DownloadableAgentRuntimeId | null {
  if (provider === 'codex-bridge') return 'codex'
  if (provider === 'claude-code') return 'claude-code'
  if (provider === 'antigravity') return 'antigravity'
  return null
}

async function pathIsDirectory(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isDirectory()
  } catch {
    return false
  }
}

export class AgentRuntimeProvisioner extends EventEmitter<AgentRuntimeProvisionerEvents> {
  private readonly installerContext: InstallerContext
  private readonly now: () => number
  private readonly prefetchGraceMs: number
  private readonly previousVersionsToKeep: number
  private readonly ensureRuntime: (options: AgentRuntimeInstallerOptions) => Promise<string>
  private readonly resolveMetadata: (options: AgentRuntimeInstallerOptions) => AgentRuntimeInstallMetadata
  private readonly operations = new Map<DownloadableAgentRuntimeId, Promise<unknown>>()
  private stateWriteTail: Promise<void> = Promise.resolve()

  constructor(options: AgentRuntimeProvisionerOptions = {}) {
    super()
    this.installerContext = options.installerContext ?? {}
    this.now = options.now ?? Date.now
    this.prefetchGraceMs = options.prefetchGraceMs ?? AGENT_RUNTIME_PREFETCH_GRACE_MS
    this.previousVersionsToKeep = Math.max(
      0,
      options.previousVersionsToKeep ?? AGENT_RUNTIME_PREVIOUS_VERSIONS_TO_KEEP,
    )
    this.ensureRuntime = options.ensureRuntime ?? ensureAgentRuntimeExecutable
    this.resolveMetadata = options.resolveMetadata ?? resolveAgentRuntimeInstallMetadata
  }

  async provisionOnStartup(): Promise<AgentRuntimeProvisioningStatus[]> {
    return await Promise.all(STARTUP_AGENT_RUNTIME_IDS.map((agentId) => (
      this.queueAgentOperation(agentId, () => this.provisionAgentOnStartup(agentId))
    )))
  }

  async ensureForProvider(provider: BrowserShellRuntimeProvider, signal?: AbortSignal): Promise<string | null> {
    signal?.throwIfAborted()
    const agentId = downloadableAgentIdForProvider(provider)
    if (!agentId) return null
    const provisioning = this.queueAgentOperation(agentId, () => this.ensureAgentForExplicitUse(agentId))
    if (!signal) return await provisioning

    // The caller can stop waiting while the installer finishes populating the cache.
    return await new Promise((resolve, reject) => {
      const abortListener = addAbortListener(signal, () => reject(signal.reason))
      void provisioning.then(resolve, reject).finally(() => abortListener[Symbol.dispose]())
    })
  }

  private installerOptions(agentId: DownloadableAgentRuntimeId): AgentRuntimeInstallerOptions {
    return { ...this.installerContext, agentId }
  }

  private emitStatus(status: AgentRuntimeProvisioningStatus): AgentRuntimeProvisioningStatus {
    console.info('[agent-runtime] provisioning status', status)
    this.emit('change', status)
    return status
  }

  private async provisionAgentOnStartup(
    agentId: DownloadableAgentRuntimeId,
  ): Promise<AgentRuntimeProvisioningStatus> {
    const trigger = 'startup' as const
    this.emitStatus({ agentId, phase: 'checking', trigger })
    let metadata: AgentRuntimeInstallMetadata | undefined
    try {
      const options = this.installerOptions(agentId)
      metadata = this.resolveMetadata(options)
      const record = (await readState(metadata.runtimeRoot)).agents[agentId]
      if (record?.retention === 'evicted') {
        await this.pruneAllTargetVersions(metadata)
        return this.emitStatus({
          agentId,
          phase: 'skipped',
          trigger,
          version: metadata.version,
          target: metadata.target,
          message: 'Runtime was previously evicted because it was never selected.',
        })
      }

      const firstProvisionedAt = record?.firstProvisionedAt
      if (
        record?.retention === 'prefetched'
        && firstProvisionedAt !== undefined
        && this.now() - firstProvisionedAt >= this.prefetchGraceMs
      ) {
        await this.pruneAllTargetVersions(metadata)
        await this.updateAgentState(metadata.runtimeRoot, agentId, (current) => {
          if (current?.retention === 'retained') return current
          return {
            ...current,
            retention: 'evicted',
            evictedAt: this.now(),
          }
        })
        return this.emitStatus({
          agentId,
          phase: 'evicted',
          trigger,
          version: metadata.version,
          target: metadata.target,
          message: 'Prefetched runtime was not selected during the retention window.',
        })
      }

      this.emitStatus({
        agentId,
        phase: 'installing',
        trigger,
        version: metadata.version,
        target: metadata.target,
      })
      const executablePath = await this.ensureRuntime(options)
      const provisionedAt = this.now()
      await this.updateAgentState(metadata.runtimeRoot, agentId, (current) => ({
        ...current,
        retention: current?.retention === 'retained' ? 'retained' : 'prefetched',
        firstProvisionedAt: current?.firstProvisionedAt ?? provisionedAt,
        lastProvisionedAt: provisionedAt,
        evictedAt: undefined,
      }))
      await this.pruneSupersededTargetVersions(metadata)
      return this.emitStatus({
        agentId,
        phase: 'ready',
        trigger,
        version: metadata.version,
        target: metadata.target,
        executablePath,
      })
    } catch (error) {
      return this.emitStatus({
        agentId,
        phase: 'error',
        trigger,
        ...(metadata ? { version: metadata.version, target: metadata.target } : {}),
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  private async ensureAgentForExplicitUse(agentId: DownloadableAgentRuntimeId): Promise<string> {
    const trigger = 'explicit-use' as const
    const mark = firstTurnPhaseTimer('agent-runtime', { agentId, trigger })
    this.emitStatus({ agentId, phase: 'checking', trigger })
    const options = this.installerOptions(agentId)
    const metadata = this.resolveMetadata(options)
    const usedAt = this.now()
    await this.updateAgentState(metadata.runtimeRoot, agentId, (current) => ({
      ...current,
      retention: 'retained',
      lastUsedAt: usedAt,
      evictedAt: undefined,
    }))
    mark('state-marked-used')
    this.emitStatus({
      agentId,
      phase: 'installing',
      trigger,
      version: metadata.version,
      target: metadata.target,
    })
    try {
      const executablePath = await this.ensureRuntime(options)
      mark('runtime-ensured')
      const provisionedAt = this.now()
      await this.updateAgentState(metadata.runtimeRoot, agentId, (current) => ({
        ...current,
        retention: 'retained',
        firstProvisionedAt: current?.firstProvisionedAt ?? provisionedAt,
        lastProvisionedAt: provisionedAt,
        lastUsedAt: current?.lastUsedAt ?? usedAt,
        evictedAt: undefined,
      }))
      await this.pruneSupersededTargetVersions(metadata)
      mark('state-finalized')
      this.emitStatus({
        agentId,
        phase: 'ready',
        trigger,
        version: metadata.version,
        target: metadata.target,
        executablePath,
      })
      return executablePath
    } catch (error) {
      this.emitStatus({
        agentId,
        phase: 'error',
        trigger,
        version: metadata.version,
        target: metadata.target,
        message: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }

  private queueAgentOperation<T>(
    agentId: DownloadableAgentRuntimeId,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.operations.get(agentId) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(operation)
    this.operations.set(agentId, next)
    void next.finally(() => {
      if (this.operations.get(agentId) === next) this.operations.delete(agentId)
    }).catch(() => undefined)
    return next
  }

  private async updateAgentState(
    runtimeRoot: string,
    agentId: DownloadableAgentRuntimeId,
    update: (current: AgentRuntimeRetentionRecord | undefined) => AgentRuntimeRetentionRecord,
  ): Promise<void> {
    const operation = this.stateWriteTail.catch(() => undefined).then(async () => {
      const state = await readState(runtimeRoot)
      state.agents[agentId] = update(state.agents[agentId])
      await writeState(runtimeRoot, state)
    })
    this.stateWriteTail = operation
    await operation
  }

  private async targetVersionDirectories(
    metadata: AgentRuntimeInstallMetadata,
  ): Promise<Array<{ version: string; versionDirectory: string; targetDirectory: string; mtimeMs: number }>> {
    const agentRoot = path.join(metadata.runtimeRoot, metadata.agentId)
    let entries
    try {
      entries = await readdir(agentRoot, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const versions = await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
      const versionDirectory = path.join(agentRoot, entry.name)
      const targetDirectory = path.join(versionDirectory, metadata.target)
      if (!await pathIsDirectory(targetDirectory)) return null
      const targetStat = await stat(targetDirectory)
      return {
        version: entry.name,
        versionDirectory,
        targetDirectory,
        mtimeMs: targetStat.mtimeMs,
      }
    }))
    return versions.filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  }

  private async removeTargetVersion(entry: {
    versionDirectory: string
    targetDirectory: string
  }): Promise<boolean> {
    if (existsSync(`${entry.targetDirectory}.lock`)) return false
    await rm(entry.targetDirectory, { recursive: true, force: true })
    try {
      if ((await readdir(entry.versionDirectory)).length === 0) {
        await rm(entry.versionDirectory, { recursive: true, force: true })
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    return true
  }

  private async pruneSupersededTargetVersions(metadata: AgentRuntimeInstallMetadata): Promise<void> {
    const previous = (await this.targetVersionDirectories(metadata))
      .filter((entry) => entry.version !== metadata.version)
      .sort((left, right) => right.mtimeMs - left.mtimeMs)
    await Promise.all(previous.slice(this.previousVersionsToKeep).map((entry) => (
      this.removeTargetVersion(entry)
    )))
  }

  private async pruneAllTargetVersions(metadata: AgentRuntimeInstallMetadata): Promise<void> {
    await Promise.all((await this.targetVersionDirectories(metadata)).map((entry) => (
      this.removeTargetVersion(entry)
    )))
  }
}

const agentRuntimeProvisioner = new AgentRuntimeProvisioner()
let startupProvisioningPromise: Promise<AgentRuntimeProvisioningStatus[]> | null = null

export function scheduleAgentRuntimeProvisioning(): Promise<AgentRuntimeProvisioningStatus[]> {
  startupProvisioningPromise ??= agentRuntimeProvisioner.provisionOnStartup()
  return startupProvisioningPromise
}

export async function ensureAgentRuntimeReadyForProvider(
  provider: BrowserShellRuntimeProvider,
  signal?: AbortSignal,
): Promise<string | null> {
  return await agentRuntimeProvisioner.ensureForProvider(provider, signal)
}

export function onAgentRuntimeProvisioningChanged(
  listener: (status: AgentRuntimeProvisioningStatus) => void,
): () => void {
  agentRuntimeProvisioner.on('change', listener)
  return () => {
    agentRuntimeProvisioner.off('change', listener)
  }
}
