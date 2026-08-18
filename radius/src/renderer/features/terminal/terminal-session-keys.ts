/**
 * Renderer-side identity keys for terminal state that outlives the
 * React tree.
 *
 * - The session key mirrors the main process's
 *   `buildTerminalSessionKey` shape (scope:conversation:project:instance)
 *   and identifies one pty session.
 * - The dock UI key (scope:conversation) and dock tabs key
 *   (scope:conversation:project) identify persisted dock UI state in
 *   `terminal-dock-store`. Tabs reset when the attached project
 *   changes; the open/height state does not.
 */

const HOME_PROJECT_SEGMENT = 'home'

function projectSegment(projectPath?: string | null): string {
  return projectPath?.trim() || HOME_PROJECT_SEGMENT
}

export function buildTerminalDockUiKey(input: {
  scopeId: string
  conversationId: string
}): string {
  return `${input.scopeId}:${input.conversationId}`
}

export function buildTerminalDockTabsKey(input: {
  scopeId: string
  conversationId: string
  projectPath?: string | null
}): string {
  return `${buildTerminalDockUiKey(input)}:${projectSegment(input.projectPath)}`
}

export function buildTerminalPageTabsKey(input: {
  scopeId: string
  conversationId: string
  projectPath?: string | null
  terminalInstanceId: string
}): string {
  return [
    'terminal-page',
    buildTerminalDockTabsKey(input),
    input.terminalInstanceId,
  ].join(':')
}

export function buildRendererTerminalSessionKey(input: {
  scopeId: string
  conversationId: string
  projectPath?: string | null
  terminalInstanceId: string
}): string {
  return `${buildTerminalDockTabsKey(input)}:${input.terminalInstanceId}`
}
