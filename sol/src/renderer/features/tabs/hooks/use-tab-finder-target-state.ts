import { useMemo } from 'react'

import {
  useChatHostActions,
  useChatHostState,
} from '@renderer/features/chat/host/browser-shell-chat-host'
import type { TabFinderTargetState } from '@renderer/features/tabs/lib/tab-finder-target'

/**
 * Project the chat-host snapshot down to just the slices the tab Finder-target
 * resolvers consume. Memoised so the returned object identity is stable until
 * one of the four source slices actually changes, keeping the resolver call
 * sites' `useCallback` deps stable across unrelated chat-host updates.
 */
export function useTabFinderTargetState(): TabFinderTargetState {
  const {
    conversationsByScopeId,
    conversationHistoryByScopeId,
    projectsById,
    tabExtrasById,
  } = useChatHostState()
  return useMemo(
    () => ({
      conversationsByScopeId,
      conversationHistoryByScopeId,
      projectsById,
      tabExtrasById,
    }),
    [conversationsByScopeId, conversationHistoryByScopeId, projectsById, tabExtrasById],
  )
}

export function useTabFinderTargetStateGetter(): () => TabFinderTargetState {
  const { getFinderTargetState } = useChatHostActions()
  return getFinderTargetState
}
