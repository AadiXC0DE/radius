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
