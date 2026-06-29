import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { writeUtf8File } from '@main/lib/encoding/safe-utf8'

/**
 * Per-conversation memory-summary injection state.
 *
 * The memory summary is a dense (~2.5k token) digest of prior Sol runs. Like
 * Codex, Sol injects it into a conversation's history exactly once and
 * re-materializes it only when that history is compacted — never on every
 * turn. Repeating it each turn wastes the same tokens on every request.
 *
 * The decision must survive provider-process respawns: an idle reset, abort
 * recovery, or host restart spawns a fresh Pi child that resumes the same
 * on-disk conversation via `--continue`, so the summary is already in history
 * and must not be re-injected. We persist a tiny marker next to the Pi session
 * files (the same per-chat directory `--continue` reads from) so the state is
 * derived from the conversation, not from a transient in-memory session.
 */

const MEMORY_INJECTION_STATE_FILENAME = 'inspector-memory-injection.json'

function stateFilePath(sessionDir: string): string {
  return path.join(sessionDir, MEMORY_INJECTION_STATE_FILENAME)
}

/**
 * Returns true when the memory summary is already present in the (resumed)
 * conversation's history and must not be re-injected. A missing or unreadable
 * marker is treated as a fresh conversation, so the summary gets injected.
 */
export async function loadMemorySummaryInjected(sessionDir: string): Promise<boolean> {
  try {
    const raw = await readFile(stateFilePath(sessionDir), 'utf8')
    const parsed = JSON.parse(raw) as { injected?: unknown }
    return parsed.injected === true
  } catch {
    return false
  }
}

/**
 * Records whether the memory summary currently lives in the conversation
 * history. Best-effort: a failed write only risks one redundant re-injection
 * on a later respawn, never a dropped or broken turn.
 */
export async function persistMemorySummaryInjected(
  sessionDir: string,
  injected: boolean,
): Promise<void> {
  try {
    await writeUtf8File(stateFilePath(sessionDir), JSON.stringify({ injected }))
  } catch {
    // Injection state is an optimization, not correctness-critical: never let a
    // failed marker write surface as a turn failure.
  }
}
