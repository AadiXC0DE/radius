import type {
  BrowserShellChatConversation,
  BrowserShellChatTabExtras,
  EnsureConversationRequest,
} from '../context/chat-conversations-state'
import { scratchPersistenceRootForConversation } from './chat-project-domain.ts'

function nonEmptyString(value: string | null | undefined): string | undefined {
  const normalized = value?.trim()
  return normalized ? normalized : undefined
}

export function persistenceRootForConversation(
  conversation: BrowserShellChatConversation | null | undefined,
  project: { rootPath: string } | null | undefined,
  fallbackRootPath?: string | null,
): string | undefined {
  if (project) return project.rootPath
  if (conversation?.workspace?.kind === 'project') return conversation.workspace.cwdPath
  if (conversation?.workspace?.kind === 'scratch') {
    return nonEmptyString(conversation.workspace.persistenceRootPath) ?? nonEmptyString(fallbackRootPath)
  }
  return nonEmptyString(fallbackRootPath)
}

export function scratchPersistenceRootForRequest(
  conversationId: string,
  request: EnsureConversationRequest,
  existingExtras?: BrowserShellChatTabExtras,
): string {
  return nonEmptyString(request.persistenceRootPath) ??
    nonEmptyString(existingExtras?.persistenceRootPath) ??
    scratchPersistenceRootForConversation(conversationId, {
      profileId: request.profileId ?? existingExtras?.profileId,
      browsingSessionId: request.browsingSessionId ?? existingExtras?.browsingSessionId,
    })
}
