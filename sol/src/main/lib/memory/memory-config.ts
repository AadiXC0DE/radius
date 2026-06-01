import path from 'node:path'

import {
  ensureSolBrowserDir,
  solBrowserHome,
} from '../persistence/sol-browser-state.ts'

export const SOL_MEMORY_ENABLED = process.env.SOL_MEMORY_ENABLED !== '0'

export const SOL_MEMORY_STAGE_ONE_MODEL = 'gpt-5.4-mini'
export const SOL_MEMORY_STAGE_TWO_MODEL = 'gpt-5.4'

export const SOL_MEMORY_STAGE_ONE_CONCURRENCY = 8
export const SOL_MEMORY_STAGE_ONE_LEASE_SECONDS = 3_600
export const SOL_MEMORY_STAGE_ONE_RETRY_DELAY_SECONDS = 3_600
export const SOL_MEMORY_STAGE_ONE_THREAD_SCAN_LIMIT = 5_000
export const SOL_MEMORY_STAGE_ONE_PRUNE_BATCH_SIZE = 200
export const SOL_MEMORY_STAGE_ONE_DEFAULT_ROLLOUT_TOKEN_LIMIT = 150_000
export const SOL_MEMORY_STAGE_ONE_CONTEXT_WINDOW_PERCENT = 70

export const SOL_MEMORY_MAX_ROLLOUTS_PER_STARTUP = 2
export const SOL_MEMORY_MAX_ROLLOUT_AGE_DAYS = 10
export const SOL_MEMORY_MIN_ROLLOUT_IDLE_HOURS = 6
export const SOL_MEMORY_MIN_RATE_LIMIT_REMAINING_PERCENT = 25
export const SOL_MEMORY_MAX_RAW_MEMORIES_FOR_CONSOLIDATION = 256
export const SOL_MEMORY_MAX_UNUSED_DAYS = 30

export const SOL_MEMORY_STAGE_TWO_LEASE_SECONDS = 3_600
export const SOL_MEMORY_STAGE_TWO_RETRY_DELAY_SECONDS = 3_600
export const SOL_MEMORY_STAGE_TWO_HEARTBEAT_SECONDS = 90
export const SOL_MEMORY_WORKSPACE_DIFF_FILENAME = 'phase2_workspace_diff.md'
export const SOL_MEMORY_WORKSPACE_DIFF_MAX_BYTES = 4 * 1024 * 1024

export const SOL_MEMORY_RAW_MEMORIES_FILENAME = 'raw_memories.md'
export const SOL_MEMORY_ROLLOUT_SUMMARIES_DIR = 'rollout_summaries'
export const SOL_MEMORY_EXTENSIONS_DIR = 'extensions'
export const SOL_MEMORY_EXTENSION_RESOURCE_RETENTION_DAYS = 7

export const SOL_MEMORY_SUMMARY_PROMPT_TOKEN_LIMIT = 2_500
export const SOL_MEMORY_DEFAULT_RETRY_REMAINING = 3

export function solBrowserConfigRoot(): string {
  return solBrowserHome()
}

export function solMemoryRoot(): string {
  return ensureSolBrowserDir(path.join(solBrowserConfigRoot(), 'memories'))
}

export function solMemoryRolloutsRoot(): string {
  return ensureSolBrowserDir(path.join(solBrowserConfigRoot(), 'memory-rollouts'))
}

export function solMemoryRolloutSummariesDir(root = solMemoryRoot()): string {
  return path.join(root, SOL_MEMORY_ROLLOUT_SUMMARIES_DIR)
}

export function solMemoryExtensionsRoot(root = solMemoryRoot()): string {
  return path.join(root, SOL_MEMORY_EXTENSIONS_DIR)
}

export function solMemoryRawMemoriesFile(root = solMemoryRoot()): string {
  return path.join(root, SOL_MEMORY_RAW_MEMORIES_FILENAME)
}

export function solMemoryWorkspaceDiffFile(root = solMemoryRoot()): string {
  return path.join(root, SOL_MEMORY_WORKSPACE_DIFF_FILENAME)
}
