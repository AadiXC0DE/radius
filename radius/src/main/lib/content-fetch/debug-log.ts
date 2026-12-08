/**
 * Optional debug-log helper for the tab-context pipeline. No-op by default;
 * writes only when both `TAB_CONTEXT_DEBUG=1` and an explicit
 * `TAB_CONTEXT_LIVE_LOG=/path/to/file` are configured.
 */

import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'

import { appendUtf8File, appendUtf8FileSync } from '../encoding/safe-utf8.ts'

const LOG_PATH = process.env.TAB_CONTEXT_LIVE_LOG?.trim() || ''
const ENABLED = process.env.TAB_CONTEXT_DEBUG === '1' && LOG_PATH.length > 0

function ensureDir(): void {
  if (!LOG_PATH) return
  const dir = path.dirname(LOG_PATH)
  if (!existsSync(dir)) {
    try {
      mkdirSync(dir, { recursive: true })
    } catch {
      // Best-effort.
    }
  }
}

function format(parts: unknown[]): string {
  const ts = new Date().toISOString()
  const body = parts
    .map((part) => {
      if (typeof part === 'string') return part
      try {
        return JSON.stringify(part)
      } catch {
        return String(part)
      }
    })
    .join(' ')
  return `${ts} ${body}\n`
}

function appendSync(parts: unknown[]): void {
  if (!LOG_PATH) return
  ensureDir()
  try {
    appendUtf8FileSync(LOG_PATH, format(parts))
  } catch {
    // Don't blow up the pipeline because of a logging failure.
  }
}

async function appendAsync(parts: unknown[]): Promise<void> {
  if (!LOG_PATH) return
  ensureDir()
  try {
    await appendUtf8File(LOG_PATH, format(parts))
  } catch {
    // Don't blow up the pipeline because of a logging failure.
  }
}

interface DebugLogger {
  (...parts: unknown[]): void
  /**
   * Synchronous append when explicitly configured via TAB_CONTEXT_DEBUG=1 and
   * TAB_CONTEXT_LIVE_LOG (no-op otherwise).
   */
  force: (...parts: unknown[]) => void
  /** Resolved path the helper writes to, or empty string when disabled. */
  readonly path: string
}

export const tabContextDebugLog: DebugLogger = Object.assign(
  (...parts: unknown[]): void => {
    if (!ENABLED) return
    void appendAsync(parts)
  },
  {
    force: (...parts: unknown[]): void => {
      if (!ENABLED) return
      appendSync(parts)
    },
    path: LOG_PATH,
  },
)
