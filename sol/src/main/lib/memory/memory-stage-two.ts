import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import {
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  unlink,
} from 'node:fs/promises'
import path from 'node:path'

import { createTwoFilesPatch } from 'diff'
import git from 'isomorphic-git'

import { parsePiRuntimeModel } from '@shared/pi/codex-models'

import { solAgentHostManager } from '../agent-runtime/host/agent-host-manager.ts'
import { getNativeSettingsPreferences } from '../../features/settings/settings-preferences-store.ts'
import { resolvePiTccTelemetryUser } from '../observability/tcc/identity.ts'
import { shouldCreatePiTccTelemetrySession } from '../observability/tcc/pi-session.ts'
import {
  SOL_MEMORY_EXTENSION_RESOURCE_RETENTION_DAYS,
  SOL_MEMORY_EXTENSIONS_DIR,
  SOL_MEMORY_MAX_RAW_MEMORIES_FOR_CONSOLIDATION,
  SOL_MEMORY_MAX_UNUSED_DAYS,
  SOL_MEMORY_ROLLOUT_SUMMARIES_DIR,
  SOL_MEMORY_STAGE_TWO_HEARTBEAT_SECONDS,
  SOL_MEMORY_STAGE_TWO_LEASE_SECONDS,
  SOL_MEMORY_STAGE_TWO_MODEL,
  SOL_MEMORY_STAGE_TWO_RETRY_DELAY_SECONDS,
  SOL_MEMORY_WORKSPACE_DIFF_FILENAME,
  SOL_MEMORY_WORKSPACE_DIFF_MAX_BYTES,
  solMemoryExtensionsRoot,
  solMemoryRawMemoriesFile,
  solMemoryRolloutSummariesDir,
  solMemoryWorkspaceDiffFile,
} from './memory-config.ts'
import { buildConsolidationPrompt } from './memory-prompts.ts'
import type { MemoryStage1Output, SolMemoryStore } from './memory-sqlite.ts'
import { writeUtf8File } from '../encoding/safe-utf8.ts'

const AUTHOR = { name: 'Sol Memory', email: 'memory@sol.local' } as const

interface StageTwoStats {
  claimed: boolean
  selected: number
  changed: boolean
  agentRan: boolean
}

function posixPath(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

function sanitizeFilePart(value: string | null | undefined, fallback: string): string {
  const slug = (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72)
  return slug || fallback
}

function sourceDatePart(output: MemoryStage1Output): string {
  return new Date(output.sourceUpdatedAt * 1000).toISOString().replace(/[:.]/g, '-')
}

function rolloutSummaryFileName(output: MemoryStage1Output): string {
  const threadPart = sanitizeFilePart(output.threadId, 'thread').slice(0, 24)
  const slug = sanitizeFilePart(output.rolloutSlug, sanitizeFilePart(output.sessionId, 'chat'))
  return `${sourceDatePart(output)}-${threadPart}-${slug}.md`
}

function truncateByBytes(text: string, maxBytes: number): string {
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes <= maxBytes) return text
  const marker = '\n\n... (phase 2 workspace diff truncated at 4 MiB)\n'
  const budget = Math.max(0, maxBytes - Buffer.byteLength(marker, 'utf8'))
  let result = text
  while (Buffer.byteLength(result, 'utf8') > budget) {
    result = result.slice(0, Math.floor(result.length * 0.9))
  }
  return result + marker
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath)
    return true
  } catch {
    return false
  }
}

async function removeIfExists(filePath: string): Promise<void> {
  try {
    await unlink(filePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

async function listWorkspaceFiles(root: string, dir = root): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const files: string[] = []
  for (const entry of entries) {
    if (entry.name === '.git') continue
    if (entry.name === SOL_MEMORY_WORKSPACE_DIFF_FILENAME) continue
    const absolute = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...await listWorkspaceFiles(root, absolute))
    } else if (entry.isFile()) {
      files.push(posixPath(path.relative(root, absolute)))
    }
  }
  return files.sort()
}

async function readUtf8IfPresent(filePath: string): Promise<string> {
  try {
    const buffer = await readFile(filePath)
    if (buffer.includes(0)) return '[binary file omitted from memory diff]\n'
    return buffer.toString('utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw error
  }
}

async function readHeadUtf8(root: string, filepath: string): Promise<string> {
  try {
    const oid = await git.resolveRef({ fs, dir: root, ref: 'HEAD' })
    const result = await git.readBlob({ fs, dir: root, oid, filepath })
    const buffer = Buffer.from(result.blob)
    if (buffer.includes(0)) return '[binary file omitted from memory diff]\n'
    return buffer.toString('utf8')
  } catch {
    return ''
  }
}

async function hasGitHead(root: string): Promise<boolean> {
  try {
    await git.resolveRef({ fs, dir: root, ref: 'HEAD' })
    return true
  } catch {
    return false
  }
}

async function ensureMemoryWorkspace(root: string): Promise<void> {
  await mkdir(root, { recursive: true })
  await mkdir(solMemoryRolloutSummariesDir(root), { recursive: true })
  await mkdir(solMemoryExtensionsRoot(root), { recursive: true })
  await removeIfExists(solMemoryWorkspaceDiffFile(root))
  if (!await fileExists(path.join(root, '.git'))) {
    await git.init({ fs, dir: root, defaultBranch: 'main' })
  }
  await git.setConfig({ fs, dir: root, path: 'user.name', value: AUTHOR.name })
  await git.setConfig({ fs, dir: root, path: 'user.email', value: AUTHOR.email })
  await git.setConfig({ fs, dir: root, path: 'commit.gpgsign', value: false })
}

function renderRawMemories(outputs: MemoryStage1Output[]): string {
  if (outputs.length === 0) {
    return [
      '# Raw Memories',
      '',
      'No selected Sol chat memories are currently available for consolidation.',
      '',
    ].join('\n')
  }

  const sections = outputs.map((output) => [
    `## ${output.threadId}`,
    '',
    `- scope_id: ${output.scopeId}`,
    `- session_id: ${output.sessionId}`,
    `- cwd: ${output.cwd || output.persistenceRootPath}`,
    `- git_branch: ${output.gitBranch ?? ''}`,
    `- source_updated_at: ${new Date(output.sourceUpdatedAt * 1000).toISOString()}`,
    `- generated_at: ${new Date(output.generatedAt * 1000).toISOString()}`,
    `- rollout_path: ${output.rolloutPath}`,
    `- rollout_summary_file: ${SOL_MEMORY_ROLLOUT_SUMMARIES_DIR}/${rolloutSummaryFileName(output)}`,
    '',
    output.rawMemory.trim(),
    '',
  ].join('\n'))

  return ['# Raw Memories', '', ...sections].join('\n')
}

function renderRolloutSummary(output: MemoryStage1Output): string {
  return [
    `# ${output.rolloutSlug || output.sessionId}`,
    '',
    `- thread_id: ${output.threadId}`,
    `- scope_id: ${output.scopeId}`,
    `- session_id: ${output.sessionId}`,
    `- cwd: ${output.cwd || output.persistenceRootPath}`,
    `- git_branch: ${output.gitBranch ?? ''}`,
    `- source_updated_at: ${new Date(output.sourceUpdatedAt * 1000).toISOString()}`,
    `- generated_at: ${new Date(output.generatedAt * 1000).toISOString()}`,
    `- rollout_path: ${output.rolloutPath}`,
    '',
    output.rolloutSummary.trim(),
    '',
  ].join('\n')
}

async function syncMemoryArtifacts(root: string, outputs: MemoryStage1Output[]): Promise<void> {
  await mkdir(solMemoryRolloutSummariesDir(root), { recursive: true })
  await writeUtf8File(solMemoryRawMemoriesFile(root), renderRawMemories(outputs))

  const selectedFiles = new Set<string>()
  for (const output of outputs) {
    const fileName = rolloutSummaryFileName(output)
    selectedFiles.add(fileName)
    await writeUtf8File(
      path.join(solMemoryRolloutSummariesDir(root), fileName),
      renderRolloutSummary(output),
    )
  }

  const summaryEntries = await readdir(solMemoryRolloutSummariesDir(root), { withFileTypes: true }).catch(() => [])
  await Promise.all(summaryEntries
    .filter((entry) => entry.isFile() && !selectedFiles.has(entry.name))
    .map((entry) => rm(path.join(solMemoryRolloutSummariesDir(root), entry.name), { force: true })))
}

async function pruneOldExtensionResources(root: string): Promise<void> {
  const cutoff = Date.now() - SOL_MEMORY_EXTENSION_RESOURCE_RETENTION_DAYS * 24 * 60 * 60 * 1000
  const extensionsRoot = path.join(root, SOL_MEMORY_EXTENSIONS_DIR)

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(absolute)
        continue
      }
      if (!entry.isFile()) continue
      if (!absolute.split(path.sep).includes('resources')) continue
      const info = await stat(absolute).catch(() => null)
      if (info && info.mtimeMs < cutoff) {
        await rm(absolute, { force: true })
      }
    }
  }

  await walk(extensionsRoot)
}

async function workspaceDiff(root: string): Promise<string> {
  const currentFiles = new Set(await listWorkspaceFiles(root))
  const trackedFiles = await git.listFiles({ fs, dir: root }).catch(() => [])
  const allFiles = [...new Set([
    ...trackedFiles.filter((file) => file !== SOL_MEMORY_WORKSPACE_DIFF_FILENAME),
    ...currentFiles,
  ])].sort()

  let diff = ''
  const hasHead = await hasGitHead(root)
  for (const filepath of allFiles) {
    const absolute = path.join(root, filepath)
    const oldText = hasHead ? await readHeadUtf8(root, filepath) : ''
    const newText = currentFiles.has(filepath) ? await readUtf8IfPresent(absolute) : ''
    if (oldText === newText) continue
    const patch = createTwoFilesPatch(
      `a/${filepath}`,
      `b/${filepath}`,
      oldText,
      newText,
      '',
      '',
      { context: 3 },
    )
    diff += patch + '\n'
    if (Buffer.byteLength(diff, 'utf8') > SOL_MEMORY_WORKSPACE_DIFF_MAX_BYTES) {
      return truncateByBytes(diff, SOL_MEMORY_WORKSPACE_DIFF_MAX_BYTES)
    }
  }
  return diff
}

async function resetMemoryBaseline(root: string): Promise<void> {
  await removeIfExists(solMemoryWorkspaceDiffFile(root))
  const currentFiles = new Set(await listWorkspaceFiles(root))
  const trackedFiles = await git.listFiles({ fs, dir: root }).catch(() => [])
  const allFiles = [...new Set([...trackedFiles, ...currentFiles])].sort()
  for (const filepath of allFiles) {
    if (currentFiles.has(filepath)) {
      await git.add({ fs, dir: root, filepath })
    } else {
      await git.remove({ fs, dir: root, filepath }).catch(() => undefined)
    }
  }

  try {
    await git.commit({
      fs,
      dir: root,
      message: 'Update Sol memory baseline',
      author: AUTHOR,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!/No changes/i.test(message)) throw error
  }
}

async function runConsolidationAgent(root: string): Promise<void> {
  const requestId = `memory-phase2-${randomUUID()}`
  const selectedModel = parsePiRuntimeModel(`openai-codex/${SOL_MEMORY_STAGE_TWO_MODEL}`)
  const preferences = getNativeSettingsPreferences()
  const telemetryEnabled = shouldCreatePiTccTelemetrySession(preferences.shareChatTelemetry)
  const telemetryUser = telemetryEnabled ? await resolvePiTccTelemetryUser() : undefined
  const end = await solAgentHostManager.startPiTurn({
    requestId,
    chatId: 'sol-memory-consolidation',
    conversationId: 'sol-memory-consolidation',
    cwd: root,
    runId: randomUUID(),
    modelId: selectedModel.runtimeModelId,
    selectedModel,
    runtimeSettings: {
      intelligenceLevel: 'medium',
      speed: 'standard',
      chatMode: 'agent',
      addCoAuthorTrailer: false,
      purpose: 'memory-consolidation',
      memoryRoot: root,
    },
    browserHarness: {
      identity: {
        browserTabId: -1,
        conversationId: 'sol-memory-consolidation',
        sessionId: 'sol-memory-consolidation',
        scopeId: 'sol-memory',
        persistenceRootPath: root,
        workspaceRootPath: root,
      },
      openBrowserTabs: [],
    },
    telemetryEnabled,
    telemetryUser,
    prompt: buildConsolidationPrompt(root),
    images: [],
  }, {
    onEvent: () => undefined,
    onAuthFallback: (message) => {
      console.warn('[sol-memory] consolidation auth fallback:', message)
    },
  })
  if (!end.ok) {
    throw new Error(end.message || `Memory consolidation agent ended with ${end.reason ?? 'unknown failure'}.`)
  }
}

async function runConsolidationAgentWithHeartbeat(
  store: SolMemoryStore,
  ownershipToken: string,
  root: string,
): Promise<void> {
  let lostLease = false
  const interval = setInterval(() => {
    try {
      if (!store.heartbeatGlobalPhase2Job(ownershipToken, SOL_MEMORY_STAGE_TWO_LEASE_SECONDS)) {
        lostLease = true
      }
    } catch (error) {
      lostLease = true
      console.warn('[sol-memory] phase 2 heartbeat failed:', error instanceof Error ? error.message : String(error))
    }
  }, SOL_MEMORY_STAGE_TWO_HEARTBEAT_SECONDS * 1000)
  try {
    await runConsolidationAgent(root)
    if (lostLease) {
      throw new Error('Memory consolidation lost its Phase 2 lease before completion.')
    }
  } finally {
    clearInterval(interval)
  }
}

export async function runSolMemoryStageTwo(
  store: SolMemoryStore,
  root: string,
): Promise<StageTwoStats> {
  const claim = store.tryClaimGlobalPhase2Job(
    `sol-memory-phase2-${randomUUID()}`,
    SOL_MEMORY_STAGE_TWO_LEASE_SECONDS,
  )
  if (claim.status !== 'claimed') {
    return { claimed: false, selected: 0, changed: false, agentRan: false }
  }

  let selectedOutputs: MemoryStage1Output[] = []
  let completedWatermark = claim.inputWatermark
  try {
    await ensureMemoryWorkspace(root)
    selectedOutputs = store.getPhase2InputSelection(
      SOL_MEMORY_MAX_RAW_MEMORIES_FOR_CONSOLIDATION,
      SOL_MEMORY_MAX_UNUSED_DAYS,
    )
    completedWatermark = Math.max(
      claim.inputWatermark,
      ...selectedOutputs.map((output) => output.sourceUpdatedAt),
    )
    await syncMemoryArtifacts(root, selectedOutputs)
    await pruneOldExtensionResources(root)

    const diff = await workspaceDiff(root)
    if (!diff.trim()) {
      store.markGlobalPhase2JobSucceeded(claim.ownershipToken, completedWatermark, selectedOutputs)
      return { claimed: true, selected: selectedOutputs.length, changed: false, agentRan: false }
    }

    await writeUtf8File(
      solMemoryWorkspaceDiffFile(root),
      truncateByBytes(diff, SOL_MEMORY_WORKSPACE_DIFF_MAX_BYTES),
    )
    await runConsolidationAgentWithHeartbeat(store, claim.ownershipToken, root)
    await resetMemoryBaseline(root)
    store.markGlobalPhase2JobSucceeded(claim.ownershipToken, completedWatermark, selectedOutputs)
    return { claimed: true, selected: selectedOutputs.length, changed: true, agentRan: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    store.markGlobalPhase2JobFailed(
      claim.ownershipToken,
      message,
      SOL_MEMORY_STAGE_TWO_RETRY_DELAY_SECONDS,
    )
    throw error
  }
}
