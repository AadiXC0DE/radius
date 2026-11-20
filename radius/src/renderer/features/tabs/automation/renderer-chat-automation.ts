import type { RadiusAutomationErrorCode } from '@sandbox-technologies/radius-cli/protocol'
import { NEWTAB_URL } from '@shared/internal-pages/urls'
import type { NewtabStartChatResult } from '@shared/internal-pages/newtab-commands'

import type {
  AutomationChatSendRequest,
  AutomationChatSendResult,
} from './tab-automation-adapter'

type ProjectAttachResult = { status: 'completed' | 'rejected' | 'cancelled'; message?: string }

/**
 * The production services a CLI-started chat goes through. They are the same
 * ones the new-tab composer and the sidebar use, so a chat started from the
 * CLI (or from another Mac) is an ordinary Radius chat: same project group,
 * same queue handoff, same journal.
 */
export interface ChatAutomationServices {
  attachProject: (
    browserTabId: number,
    projectPath: string,
    projectLabel: string,
    options: { workspaceKind: 'project' },
  ) => Promise<ProjectAttachResult>
  createMessageId: () => string
  /**
   * Queues a message for a conversation that is open in a tab, and returns that
   * tab. Null when no tab in this window shows the conversation.
   */
  continueConversation: (conversationId: string, prompt: string, clientMessageId: string) => Promise<number | null>
  openTab: (url: string, options: { active: boolean }) => Promise<number | null>
  submitInitialMessage: (options: {
    browserTabId: number
    forceNewConversation: true
    initialMessage: { clientMessageId: string; displayText: string; text: string }
    runtime?: { model: string; provider: string }
    transitionInPlace: true
  }) => Promise<NewtabStartChatResult>
}

function failure(code: RadiusAutomationErrorCode, message: string): Error {
  return Object.assign(new Error(message), { code })
}

function projectLabel(projectPath: string): string {
  const normalized = projectPath.replace(/[\\/]+$/u, '')
  return normalized.split(/[\\/]/u).pop() || projectPath
}

export async function sendAutomationChat(
  request: AutomationChatSendRequest,
  services: ChatAutomationServices,
): Promise<AutomationChatSendResult> {
  if (request.conversationId) {
    const tabId = await services.continueConversation(
      request.conversationId,
      request.prompt,
      services.createMessageId(),
    )
    if (tabId === null) {
      throw failure('CHAT_NOT_FOUND', `Conversation ${request.conversationId} is not open in a tab of this window`)
    }
    return { conversationId: request.conversationId, projectPath: request.projectPath ?? null, tabId }
  }

  const projectPath = request.projectPath?.replace(/[\\/]+$/u, '')
  if (!projectPath) throw failure('INVALID_REQUEST', 'A new chat needs a project path')

  // In the background: starting work on this Mac must not take over its screen.
  const tabId = await services.openTab(NEWTAB_URL, { active: false })
  if (tabId === null) throw failure('COMMAND_CONFLICT', 'A tab for the chat could not be created')

  const attachment = await services.attachProject(tabId, projectPath, projectLabel(projectPath), {
    workspaceKind: 'project',
  })
  if (attachment.status !== 'completed') {
    throw failure('COMMAND_CONFLICT', attachment.message ?? `The project at ${projectPath} could not be attached`)
  }

  const started = await services.submitInitialMessage({
    browserTabId: tabId,
    forceNewConversation: true,
    initialMessage: {
      clientMessageId: services.createMessageId(),
      displayText: request.prompt,
      text: request.prompt,
    },
    ...(request.runtime ? { runtime: request.runtime } : {}),
    transitionInPlace: true,
  })
  if (!started.ok) throw failure('COMMAND_CONFLICT', started.error)
  return { conversationId: started.chatId, projectPath, tabId: started.browserTabId }
}

/** Binds the window's own services. Imported lazily so automation stays cheap to load. */
export async function windowChatAutomationServices(
  openTab: ChatAutomationServices['openTab'],
): Promise<ChatAutomationServices> {
  const [
    { rendererChatTabRoutingService },
    { rendererProjectCommandService },
    { rendererChatConversationService },
    { rendererChatContextService },
    { enqueuePageChatMessage },
    { rendererNativeBrowserShellTabsBridgeStore },
    { codexBridgeRuntimeModelId },
  ] = await Promise.all([
    import('@renderer/features/tabs/runtime/renderer-chat-tab-routing-service'),
    import('@renderer/features/tabs/runtime/renderer-project-command-service'),
    import('@renderer/features/chat/host/renderer-chat-conversation-service'),
    import('@renderer/features/chat/host/renderer-chat-context-service'),
    import('@renderer/features/chat/host/browser-shell-queued-messages-store'),
    import('@renderer/features/native-shell/native-browser-shell-tabs-bridge'),
    import('@shared/codex/codex-bridge-runtime'),
  ])
  return {
    attachProject: (browserTabId, projectPath, label, options) => (
      rendererProjectCommandService.attachProjectToBrowserTabAndGroup(browserTabId, projectPath, label, options)
    ),
    continueConversation: async (conversationId, prompt, clientMessageId) => {
      // The message goes through the same queue the composer uses, so it
      // starts a turn when the conversation is idle and waits its turn when not.
      const tabs = rendererNativeBrowserShellTabsBridgeStore.getSnapshot()?.source.getSnapshot()?.tabs ?? []
      for (const tab of tabs) {
        const identity = rendererChatConversationService.getSelectedConversationForTab({ browserTabId: tab.tabId })
        if (identity?.conversation.id !== conversationId) continue
        const context = rendererChatContextService.resolveChatContext(identity)
        if (!context) continue
        enqueuePageChatMessage(context, { clientMessageId, displayText: prompt, text: prompt })
        return tab.tabId
      }
      return null
    },
    createMessageId: () => crypto.randomUUID(),
    openTab,
    submitInitialMessage: ({ runtime, ...options }) => rendererChatTabRoutingService.submitInitialMessage({
      ...options,
      // Runtime selections use provider-qualified model ids; a bare Codex model
      // id would otherwise fall back to the catalog default.
      ...(runtime ? {
        runtime: runtime.provider === 'codex-bridge'
          ? { ...runtime, model: codexBridgeRuntimeModelId(runtime.model) }
          : runtime,
      } : {}),
    }),
  }
}
