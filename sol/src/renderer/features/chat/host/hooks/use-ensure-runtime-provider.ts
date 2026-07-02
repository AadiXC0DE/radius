import * as React from 'react'

import {
  defaultModelForProvider,
  isEnabledRuntimeProvider,
  isModelForProvider,
} from '@renderer/features/chat/runtime/browser-shell-runtime-providers'
import { debugHarnessSelection } from '@renderer/features/chat/debug/harness-selection-debug-log'

import type { ActiveConversationIdentity } from '../../context/chat-conversations-context'
import type { useBrowserShellChatHost } from '../browser-shell-chat-host'

type Host = ReturnType<typeof useBrowserShellChatHost>

/**
 * Keep the active conversation's runtime/model coherent for the selected
 * provider without overwriting unavailable third-party providers.
 *
 * Older persisted state can carry model ids that are not present in the
 * selected provider catalog anymore. Those get repaired to the provider's
 * catalog default; missing providers stay visible as unavailable so users
 * can recover by explicitly selecting an installed harness. Repairs are not
 * user intent, so they never overwrite the remembered last-used selection
 * (`recordLastUsed: false`).
 */
export function useEnsureRuntimeProvider(
  activeConversation: ActiveConversationIdentity,
  host: Host,
): void {
  const conversationId = activeConversation.conversation.id
  const runtime = host.getRuntimeSelection(conversationId)
  const provider = runtime?.provider ?? null
  const model = runtime?.model ?? null

  React.useEffect(() => {
    if (!provider) return
    if (!isEnabledRuntimeProvider(provider)) {
      debugHarnessSelection('ensure-runtime-provider:preserve-unavailable', {
        conversationId,
        provider,
        model,
      })
      return
    }
    if (isModelForProvider(provider, model)) return
    const nextModel = defaultModelForProvider(provider)
    debugHarnessSelection('ensure-runtime-provider:repair-model', {
      conversationId,
      provider,
      previousModel: model,
      nextModel,
    })
    host.setRuntimeSelection(
      conversationId,
      { provider, model: nextModel },
      { recordLastUsed: false },
    )
  }, [conversationId, host, model, provider])
}
