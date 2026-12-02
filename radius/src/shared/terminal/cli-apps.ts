import type { BrowserShellTerminalSnapshot } from './contracts'

/**
 * A CLI app that owns a terminal tab's identity while it runs in the
 * foreground: the tab shows the app's OSC title and favicon and hides the
 * stop-square command indicator.
 *
 * To support a new provider, add a descriptor here and a favicon entry in
 * `renderer/features/tabs/lib/chat-page-favicon.ts`.
 */
export interface TerminalCliAppDescriptor {
  id: string
  /** Foreground command basenames reported by the shell preexec marker. */
  commandNames: readonly string[]
  /** OSC 0/2 title prefixes; fallback when the command name is unavailable (e.g. launched through a wrapper script). */
  titlePrefixes?: readonly string[]
}

export const TERMINAL_CLI_APPS = [
  {
    id: 'claude-code',
    commandNames: ['claude'],
    // Claude Code prefixes the terminal title it sets with this glyph
    // (e.g. "✳ Fix logout issue on app updates").
    titlePrefixes: ['✳'],
  },
  {
    id: 'gemini-cli',
    commandNames: ['gemini'],
    titlePrefixes: ['Gemini CLI'],
  },
] as const satisfies readonly TerminalCliAppDescriptor[]

export type TerminalCliAppId = (typeof TERMINAL_CLI_APPS)[number]['id']

type TerminalCliAppSignals = Pick<
  BrowserShellTerminalSnapshot,
  'commandRunning' | 'commandName' | 'title'
>

export function detectTerminalCliAppId(
  snapshot: TerminalCliAppSignals | null | undefined,
): TerminalCliAppId | null {
  if (!snapshot?.commandRunning) return null

  const commandName = snapshot.commandName
  const title = snapshot.title?.trimStart()
  for (const app of TERMINAL_CLI_APPS) {
    if (commandName && (app.commandNames as readonly string[]).includes(commandName)) return app.id
    if (title && app.titlePrefixes?.some((prefix) => title.startsWith(prefix))) return app.id
  }
  return null
}

/** Coerces an untrusted page-message value to a known CLI app id. */
export function normalizeTerminalCliAppId(value: unknown): TerminalCliAppId | null {
  return TERMINAL_CLI_APPS.find((app) => app.id === value)?.id ?? null
}
