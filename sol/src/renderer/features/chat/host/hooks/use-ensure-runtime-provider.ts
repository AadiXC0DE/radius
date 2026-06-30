import * as React from 'react'

import {
  defaultModelForProvider,
  isEnabledRuntimeProvider,
  isModelForProvider,
  isRuntimeProvider,
  normalizeBrowserShellRuntimeProvider,
} from '@renderer/features/chat/runtime/browser-shell-runtime-providers'

import type { ActiveConversationIdentity } from '../../context/chat-conversations-context'
import type { useBrowserShellChatHost } from '../browser-shell-chat-host'

type Host = ReturnType<typeof useBrowserShellChatHost>

/**
 * Normalize an unknown runtime provider for the active conversation
 * back to the visible default agent runtime.
 *
 * Older persisted state can carry provider ids that the current build
 * no longer ships (e.g. removed providers); without this guard the
 * model picker would render with a missing selection and the
 * model dropdown would be empty.
 */
export function useEnsureRuntimeProvider(
  activeConversation: ActiveConversationIdentity,
  host: Host,
): void {
  const conversationId = activeConversation.conversation.id
  const runtime = host.activeChatContext?.runtime ?? null
  const provider = runtime?.provider ?? null
  const model = runtime?.model ?? null

  React.useEffect(() => {
    if (!provider) return
    if (!isRuntimeProvider(provider) || !isEnabledRuntimeProvider(provider)) {
      const nextProvider = normalizeBrowserShellRuntimeProvider(provider)
      host.setRuntimeSelection(conversationId, {
        provider: nextProvider,
        model: defaultModelForProvider(nextProvider),
      })
      return
    }
    if (isModelForProvider(provider, model)) return
    host.setRuntimeSelection(conversationId, {
      provider,
      model: defaultModelForProvider(provider),
    })
  }, [conversationId, host, model, provider])
}
