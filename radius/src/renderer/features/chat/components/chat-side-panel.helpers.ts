import type {
  ActiveConversationIdentity,
  BrowserShellChatTabExtras,
} from '../context/chat-conversations-state'

interface ChatSidePanelProject {
  rootPath: string
  label: string
}

interface ResolveChatSidePanelTargetContextOptions {
  activeBrowserTabId: number | null
  activeConversation: ActiveConversationIdentity | null
  projectsById: Record<string, ChatSidePanelProject | undefined>
  tabExtrasById: Record<number, BrowserShellChatTabExtras | undefined>
}

export interface ChatSidePanelTargetContext {
  targetBrowserTabId: number | null
  targetTabExtras?: BrowserShellChatTabExtras
  projectPath?: string
  projectLabel?: string | null
  persistenceRootPath?: string | null
  diffProjectPath: string | null
  diffProjectLabel: string | null
}

export function resolveChatSidePanelTargetContext({
  activeBrowserTabId,
  activeConversation,
  projectsById,
  tabExtrasById,
}: ResolveChatSidePanelTargetContextOptions): ChatSidePanelTargetContext {
  const targetBrowserTabId = activeConversation?.browserTabId ?? activeBrowserTabId
  if (targetBrowserTabId === null) {
    return {
      targetBrowserTabId,
      diffProjectPath: null,
      diffProjectLabel: null,
    }
  }

  const targetTabExtras = tabExtrasById[targetBrowserTabId]
  const conversationWorkspace = activeConversation?.conversation.workspace
  const workspaceProject = conversationWorkspace?.kind === 'project' ? conversationWorkspace : null
  const projectId = activeConversation?.conversation.projectId ?? workspaceProject?.projectId
  const project = projectId ? projectsById[projectId] : null
  const projectPath = project?.rootPath ?? workspaceProject?.cwdPath ?? targetTabExtras?.projectPath
  const projectLabel = project?.label ?? targetTabExtras?.projectLabel

  return {
    targetBrowserTabId,
    targetTabExtras,
    projectPath,
    projectLabel,
    persistenceRootPath: project?.rootPath ?? targetTabExtras?.persistenceRootPath,
    diffProjectPath: projectPath ?? null,
    diffProjectLabel: projectLabel ?? null,
  }
}

/**
 * Whether a shortcut forwarded from a page (`browser-shell:website-keybinding`)
 * should close the side chat. Only a bare Escape qualifies, the page must not
 * have consumed it, and the conversation must not be mid-turn: while the agent
 * is working, an Escape reaching the page is far more likely the agent's own
 * `tab.cua.keypress('Escape')` (or a stray key in a tab it is driving) than a
 * user asking to close the panel. The user's own Escape still closes the panel
 * through the host `keydown` and `globalShortcut` paths, which page-forwarded
 * events never take.
 */
export function shouldCloseChatPanelForWebsiteKeybinding(input: {
  accelerator: string | undefined
  defaultPrevented: boolean
  conversationTurnActive: boolean
}): boolean {
  if (input.accelerator !== 'Esc') return false
  if (input.defaultPrevented) return false
  if (input.conversationTurnActive) return false
  return true
}
