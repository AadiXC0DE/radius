import { readFile } from 'node:fs/promises'

import {
  DEFAULT_TAB_TEAR_OUT_DEBUG_CONFIG,
  type DeepPartial,
  type TabTearOutDebugConfig,
  type TabTearOutDebugExportFormat,
  type TabTearOutDebugState,
} from '@shared/tabs/tab-tearout-debug'
import {
  parseTabTearOutProbeLogNdjson,
  type ParsedTabTearOutProbeRun,
} from '@shared/tabs/tab-tearout-probe-parser'

const TAB_TEAR_OUT_DEBUG_LOG_PATH = process.env.RADIUS_TAB_TEAR_OUT_DEBUG_LOG_PATH?.trim() || ''
const MAX_DEBUG_RUNS = 12

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cloneConfig<T>(value: T): T {
  return structuredClone(value)
}

function mergeConfig<T extends Record<string, unknown>>(base: T, patch?: DeepPartial<T>): T {
  if (!patch) {
    return cloneConfig(base)
  }

  const next = cloneConfig(base)
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue
    }

    if (isRecord(next[key]) && isRecord(value)) {
      next[key] = mergeConfig(next[key] as Record<string, unknown>, value as DeepPartial<Record<string, unknown>>) as T[keyof T]
      continue
    }

    next[key] = cloneConfig(value) as T[keyof T]
  }

  return next
}

function diffConfig<T extends Record<string, unknown>>(current: T, defaults: T): Partial<T> {
  const diff: Partial<T> = {}

  for (const key of Object.keys(current) as Array<keyof T>) {
    const currentValue = current[key]
    const defaultValue = defaults[key]

    if (isRecord(currentValue) && isRecord(defaultValue)) {
      const nestedDiff = diffConfig(currentValue, defaultValue)
      if (Object.keys(nestedDiff).length > 0) {
        diff[key] = nestedDiff as T[keyof T]
      }
      continue
    }

    if (currentValue !== defaultValue) {
      diff[key] = cloneConfig(currentValue) as T[keyof T]
    }
  }

  return diff
}

function summarizeDiff(
  current: Record<string, unknown>,
  defaults: Record<string, unknown>,
  prefix = '',
): string[] {
  const lines: string[] = []

  for (const key of Object.keys(current)) {
    const currentValue = current[key]
    const defaultValue = defaults[key]
    const path = prefix ? `${prefix}.${key}` : key

    if (isRecord(currentValue) && isRecord(defaultValue)) {
      lines.push(...summarizeDiff(currentValue, defaultValue, path))
      continue
    }

    if (currentValue !== defaultValue) {
      lines.push(`${path}: ${String(defaultValue)} -> ${String(currentValue)}`)
    }
  }

  return lines
}

function sortRunsNewestFirst(runs: ParsedTabTearOutProbeRun[]): ParsedTabTearOutProbeRun[] {
  return [...runs].sort((left, right) => {
    const leftTimestamp = left.steps[left.steps.length - 1]?.timestamp ?? 0
    const rightTimestamp = right.steps[right.steps.length - 1]?.timestamp ?? 0
    return rightTimestamp - leftTimestamp
  })
}

let currentConfig = cloneConfig(DEFAULT_TAB_TEAR_OUT_DEBUG_CONFIG)

export async function getTabTearOutDebugRuns(): Promise<ParsedTabTearOutProbeRun[]> {
  if (!TAB_TEAR_OUT_DEBUG_LOG_PATH) return []
  try {
    const ndjson = await readFile(TAB_TEAR_OUT_DEBUG_LOG_PATH, 'utf8')
    return sortRunsNewestFirst(parseTabTearOutProbeLogNdjson(ndjson)).slice(0, MAX_DEBUG_RUNS)
  } catch {
    return []
  }
}

export function getTabTearOutDebugConfig(): TabTearOutDebugConfig {
  return cloneConfig(currentConfig)
}

export function updateTabTearOutDebugConfig(
  patch: DeepPartial<TabTearOutDebugConfig>,
): TabTearOutDebugConfig {
  currentConfig = mergeConfig(currentConfig, patch)
  return getTabTearOutDebugConfig()
}

export function resetTabTearOutDebugConfig(): TabTearOutDebugConfig {
  currentConfig = cloneConfig(DEFAULT_TAB_TEAR_OUT_DEBUG_CONFIG)
  return getTabTearOutDebugConfig()
}

export async function getTabTearOutDebugState(): Promise<TabTearOutDebugState> {
  return {
    config: getTabTearOutDebugConfig(),
    defaults: cloneConfig(DEFAULT_TAB_TEAR_OUT_DEBUG_CONFIG),
    runs: await getTabTearOutDebugRuns(),
  }
}

export function getTabTearOutDebugExport(
  format: TabTearOutDebugExportFormat,
  config = currentConfig,
): string {
  if (format === 'full-json') {
    return JSON.stringify(config, null, 2)
  }

  if (format === 'diff-json') {
    return JSON.stringify(diffConfig(config, DEFAULT_TAB_TEAR_OUT_DEBUG_CONFIG), null, 2)
  }

  const lines = summarizeDiff(config, DEFAULT_TAB_TEAR_OUT_DEBUG_CONFIG)
  return lines.length > 0 ? lines.join('\n') : 'No changes from defaults.'
}

