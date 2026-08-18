import * as React from 'react'

import type { AgentRunEntry } from '@inspector/chat-core'
import type { ToolHostPlanReply } from '@inspector/chat-ui/tools'
import type {
  BrowserShellChatEndPayload,
  BrowserShellChatMode,
  BrowserShellPlanReplyPayload,
  BrowserShellPlanReplyResponse,
} from '@shared/chat/contracts'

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
    const blocking = reply.proposal.interaction === 'blocking-current-turn'
    if (blocking !== isStreaming) return Promise.resolve()
    const payload: BrowserShellPlanReplyPayload = {
      proposalId: reply.proposal.proposalId,
      requestId: reply.proposal.requestId,
      conversationId: activeConversation.conversation.id,
      provider: reply.proposal.provider,
      actionId: reply.actionId,
      markdown: reply.markdown,
      ...(reply.guidance?.trim() ? { guidance: reply.guidance.trim() } : {}),
      ...(reply.editedMarkdown?.trim() ? { editedMarkdown: reply.editedMarkdown.trim() } : {}),
    }
    return respondToPlan(payload).then((response) => {
      if (!response.ok) throw new Error(response.error)
      markPlanHandled(reply.proposal.proposalId)
      const { continuation } = response
      if (continuation.kind === 'none') return
      const { chatMode } = continuation
      hostActions.setRuntimeSelection(activeConversation.conversation.id, { chatMode })
      if (continuation.kind === 'current-turn') return
      setPendingPlanFollowup({
        browserTabId: activeConversation.browserTabId,
        conversationId: activeConversation.conversation.id,
        prompt: continuation.message,
        chatMode,
      })
    })
  }, [
    activeConversation.browserTabId,
    activeConversation.conversation.id,
    hostActions,
    isStreaming,
    markPlanHandled,
  ])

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
  }
}

async function respondToPlan(
  payload: BrowserShellPlanReplyPayload,
): Promise<BrowserShellPlanReplyResponse> {
  const coronaAgent = (window as Window & {
    chrome?: { corona?: { agent?: { replyToPlan?: (request: BrowserShellPlanReplyPayload) => Promise<BrowserShellPlanReplyResponse> } } }
  }).chrome?.corona?.agent
  if (typeof coronaAgent?.replyToPlan === 'function') return await coronaAgent.replyToPlan(payload)
  if (typeof window.browserShell?.chatPlanReply === 'function') return await window.browserShell.chatPlanReply(payload)
  return { ok: false, error: 'Plan responses are unavailable in this chat surface.' }
}
