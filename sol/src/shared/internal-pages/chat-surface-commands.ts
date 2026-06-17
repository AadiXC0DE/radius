import type { BrowserShellWorkspaceKind } from '../worktrees/contracts'

type ChatSurfaceOpenUrlPost = (channel: 'chat:open-url', payload: { url: string; fullscreen?: boolean }) => void
type ChatSurfaceOpenUrlInSplitPost = (channel: 'chat:open-url-in-split', payload: { url: string }) => void
type ChatSurfaceTerminalFocusPost = (
  channel: 'chat:terminal-focus-changed',
  payload: { focused: boolean }
) => void
type ChatSurfaceAttachProjectPost = (channel: 'chat:attach-project', payload: { requestId: string }) => void
type ChatSurfaceRemoveProjectPost = (channel: 'chat:remove-project', payload: Record<string, never>) => void
type ChatSurfaceSelectRecentProjectPost = (
  channel: 'chat:select-recent-project',
  payload: {
    path: string
    label: string
    kind?: BrowserShellWorkspaceKind
    workspaceId?: string
    sourceProjectPath?: string
  },
) => void

export function sendChatSurfaceOpenUrl(post: ChatSurfaceOpenUrlPost, url: string): void {
  post('chat:open-url', { url, fullscreen: true })
}

export function sendChatSurfaceOpenUrlInSplit(post: ChatSurfaceOpenUrlInSplitPost, url: string): void {
  post('chat:open-url-in-split', { url })
}

export function sendChatSurfaceTerminalFocusChanged(
  post: ChatSurfaceTerminalFocusPost,
  focused: boolean,
): void {
  post('chat:terminal-focus-changed', { focused })
}

export function sendChatSurfaceAttachProject(post: ChatSurfaceAttachProjectPost): void {
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  post('chat:attach-project', { requestId })
}

export function sendChatSurfaceRemoveProject(post: ChatSurfaceRemoveProjectPost): void {
  post('chat:remove-project', {})
}

export function sendChatSurfaceSelectRecentProject(
  post: ChatSurfaceSelectRecentProjectPost,
  payload: {
    path: string
    label: string
    kind?: BrowserShellWorkspaceKind
    workspaceId?: string
    sourceProjectPath?: string
  },
): void {
  post('chat:select-recent-project', payload)
}
