export type BrowserShellConversationScopeKind = 'project' | 'no-project' | 'ephemeral'

export type BrowserShellConversationScopeRequest = {
  browserTabId: number
  profileId?: string | null
  projectPath?: string | null
  browsingSessionId?: string | null
}

function normalizeProjectPath(projectPath: string): string {
  return projectPath.trim().replace(/\\/g, '/').replace(/\/+$/, '')
}

export function getBrowserShellConversationScopeId(
  request: BrowserShellConversationScopeRequest,
): string {
  if (request.projectPath?.trim()) {
    return `scope:project:${normalizeProjectPath(request.projectPath)}`
  }
  if (request.profileId?.trim()) {
    return `no-project:${request.profileId.trim()}:${request.browserTabId}`
  }
  return `ephemeral:${request.browserTabId}`
}

export function getBrowserShellConversationScopeKind(
  request: BrowserShellConversationScopeRequest,
): BrowserShellConversationScopeKind {
  if (request.projectPath?.trim()) return 'project'
  if (request.profileId?.trim()) return 'no-project'
  return 'ephemeral'
}
