import type { AgentHarnessSlashCommand } from '../agent-runtime/harness-slash-commands.ts'

/**
 * Slash commands the Claude Code harness elevates into Radius's composer.
 *
 * Curated, not exhaustive: every entry must be verified to execute when it
 * arrives as message text over stream-json input (the CLI's TUI-only commands
 * — /login, /config, /mcp, /help — render terminal UI Radius can't host and must
 * never be listed here). Commands needing a dedicated Radius affordance declare
 * `handling: { kind: 'radius-ui', affordance }` instead of passthrough; the
 * renderer hides them until it registers a handler for that affordance.
 */
export const CLAUDE_CODE_SLASH_COMMANDS: readonly AgentHarnessSlashCommand[] = [
  {
    name: 'compact',
    description: 'Summarize this conversation to free up context',
    source: 'built-in',
    // Verified end-to-end (ISSUE-0): the CLI compacts and emits a
    // compact_boundary Radius renders as a divider. Immediate dispatch — no
    // arguments to compose.
    handling: { kind: 'passthrough', invoke: 'immediate' },
  },
]
