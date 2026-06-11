import * as React from 'react'

import type { AgentRunEntry } from '@inspector/chat-core'
import type { ToolHostPlanReply } from '@inspector/chat-ui/tools'
import type { BrowserShellChatEndPayload, BrowserShellChatMode } from '@shared/chat/contracts'

import type { ActiveConversationIdentity } from '../context/chat-conversations-context'
import type { ChatHostActions } from '../host/browser-shell-chat-host'
import {
  findLatestCompletedPlanSurface,
  shouldOfferCompletedPlanReply,
  type UserMessageEntry,
} from './chat-surface.helpers'

type PendingPlanFollowup = {
  browserTabId: number
  conversationId: string
  prompt: string
  chatMode: BrowserShellChatMode
}

type UsePlanReplyFlowArgs = {
  activeConversation: ActiveConversationIdentity
  agentRuns: readonly AgentRunEntry[]
  userMessageEntries: readonly UserMessageEntry[]
  isStreaming: boolean
  runtimeChatMode: BrowserShellChatMode | undefined
  lastTurnEnd?: BrowserShellChatEndPayload | null
  hostActions: Pick<ChatHostActions, 'setRuntimeSelection' | 'setPendingSeedForBrowserTab'>
}

export function usePlanReplyFlow({
  activeConversation,
  agentRuns,
  userMessageEntries,
  isStreaming,
  runtimeChatMode,
  lastTurnEnd,
  hostActions,
}: UsePlanReplyFlowArgs) {
  const [handledPlanKeyByConversationId, setHandledPlanKeyByConversationId] =
    React.useState<Record<string, string | undefined>>({})
  const [pendingPlanFollowup, setPendingPlanFollowup] =
    React.useState<PendingPlanFollowup | null>(null)

  const latestCompletedPlan = React.useMemo(
    () => findLatestCompletedPlanSurface(agentRuns),
    [agentRuns],
  )
  const latestUserTurnIndex = userMessageEntries[userMessageEntries.length - 1]?.turnIndex ?? -1
  const handledPlanKey = handledPlanKeyByConversationId[activeConversation.conversation.id]
  const activePlanReply = shouldOfferCompletedPlanReply({
    isStreaming,
    latestCompletedPlan,
    latestUserTurnIndex,
    handledPlanKey,
    lastTurnEnd,
  })
    ? latestCompletedPlan
    : null

  const markPlanHandled = React.useCallback((planKey: string | undefined) => {
    if (!planKey) return
    setHandledPlanKeyByConversationId((previous) => ({
      ...previous,
      [activeConversation.conversation.id]: planKey,
    }))
  }, [activeConversation.conversation.id])

  const handlePlanReply = React.useCallback((reply: ToolHostPlanReply) => {
    if (isStreaming) return
    const chatMode: BrowserShellChatMode = reply.action === 'execute' ? 'agent' : 'plan'
    const nextPrompt = reply.action === 'execute'
      ? 'Implement the plan.'
      : (reply.guidance?.trim() ?? '')
    markPlanHandled(reply.planKey ?? reply.callId ?? reply.runId)
    hostActions.setRuntimeSelection(activeConversation.conversation.id, { chatMode })
    setPendingPlanFollowup({
      browserTabId: activeConversation.browserTabId,
      conversationId: activeConversation.conversation.id,
      prompt: nextPrompt,
      chatMode,
    })
  }, [
    activeConversation.browserTabId,
    activeConversation.conversation.id,
    hostActions,
    isStreaming,
    markPlanHandled,
  ])

  const handlePlanDismiss = React.useCallback((
    reply: Pick<ToolHostPlanReply, 'planKey' | 'callId' | 'runId'>,
  ) => {
    markPlanHandled(reply.planKey ?? reply.callId ?? reply.runId)
  }, [markPlanHandled])

  React.useEffect(() => {
    if (!pendingPlanFollowup) return
    if (isStreaming) return
    if (pendingPlanFollowup.browserTabId !== activeConversation.browserTabId) return
    if (pendingPlanFollowup.conversationId !== activeConversation.conversation.id) return
    if ((runtimeChatMode ?? 'agent') !== pendingPlanFollowup.chatMode) return

    hostActions.setPendingSeedForBrowserTab(
      pendingPlanFollowup.browserTabId,
      pendingPlanFollowup.prompt,
    )
    setPendingPlanFollowup(null)
  }, [
    activeConversation.browserTabId,
    activeConversation.conversation.id,
    hostActions,
    isStreaming,
    pendingPlanFollowup,
    runtimeChatMode,
  ])

  return {
    activePlanReply,
    handlePlanReply,
    handlePlanDismiss,
  }
}
