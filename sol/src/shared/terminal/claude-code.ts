import type { BrowserShellTerminalSnapshot } from './contracts'

/**
 * Claude Code prefixes the OSC terminal title it sets with this glyph
 * (e.g. "✳ Fix logout issue on app updates").
 */
const CLAUDE_CODE_TITLE_PREFIX = '✳'

export function isClaudeCodeTerminalSnapshot(
  snapshot: Pick<BrowserShellTerminalSnapshot, 'commandRunning' | 'commandName' | 'title'> | null | undefined,
): boolean {
  if (!snapshot?.commandRunning) return false
  if (snapshot.commandName === 'claude') return true
  return snapshot.title?.trimStart().startsWith(CLAUDE_CODE_TITLE_PREFIX) === true
}
