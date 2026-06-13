/**
 * Single debug-log helper for the tab-context pipeline. Writes to
 * `<repo-root>/inspector/.cursor/tab-context-debug.log` when
 * `TAB_CONTEXT_DEBUG=1` is set in the environment OR when called via
 * `tabContextDebugLog.force(...)`.
 *
 * The matching reset / grep / extract scripts under
 * `browser-shell/scripts/tab-context/` operate on the same file.
 */

import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'

import { appendUtf8File, appendUtf8FileSync } from '../encoding/safe-utf8.ts'

function isTabContextSkillRoot(cursorDir: string): boolean {
  return existsSync(path.join(cursorDir, 'skills', 'tab-context-iteration', 'SKILL.md'))
}

function resolveDebugLogPath(): string {
  if (process.env.TAB_CONTEXT_LIVE_LOG) return process.env.TAB_CONTEXT_LIVE_LOG
  // Walk parent dirs collecting every `.cursor` candidate; prefer the
  // one that hosts the tab-context iteration skill (so logs land next to
  // the failure-signature table referenced by `scripts/tab-context/`),
  // and fall back to the first candidate if none host the skill.
  const candidates: string[] = []
  let dir = process.cwd()
  for (let i = 0; i < 12; i += 1) {
    const direct = path.join(dir, '.cursor')
    if (existsSync(direct)) candidates.push(direct)
    const nested = path.join(dir, 'inspector', '.cursor')
    if (existsSync(nested)) candidates.push(nested)
    const next = path.dirname(dir)
    if (next === dir) break
    dir = next
  }
  const preferred = candidates.find(isTabContextSkillRoot) ?? candidates[0]
  if (preferred) return path.join(preferred, 'tab-context-debug.log')
  return path.join(process.cwd(), '.tab-context-debug.log')
}

const LOG_PATH = resolveDebugLogPath()
const ENABLED = process.env.TAB_CONTEXT_DEBUG === '1'

function ensureDir(): void {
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
  ensureDir()
  try {
    appendUtf8FileSync(LOG_PATH, format(parts))
  } catch {
    // Don't blow up the pipeline because of a logging failure.
  }
}

async function appendAsync(parts: unknown[]): Promise<void> {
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
   * Always write regardless of TAB_CONTEXT_DEBUG. Uses a SYNC append so
   * the entry survives a process.exit immediately after — short-lived
   * scripts (bench, replay-fixture, snapshot-prompt) rely on this.
   */
  force: (...parts: unknown[]) => void
  /** Resolved path the helper writes to (for tests / scripts). */
  readonly path: string
}

export const tabContextDebugLog: DebugLogger = Object.assign(
  (...parts: unknown[]): void => {
    if (!ENABLED) return
    void appendAsync(parts)
  },
  {
    force: (...parts: unknown[]): void => {
      appendSync(parts)
    },
    path: LOG_PATH,
  },
)
