import * as React from 'react'

import type { AgentRunEntry } from '@inspector/chat-core'

import type { ChatTranscriptUserEntry } from './ChatTranscriptUserEntry'

export interface AgentStreamingContextValue {
  isAwaitingAgentEvent: boolean
  isStreaming: boolean
  isCompacting: boolean
  lastAgentRunKey: string | null
  userMessageEntries: ChatTranscriptUserEntry[]
  agentRunEntries: AgentRunEntry[]
  planningStatusOverride?: string
}

const DEFAULT_VALUE: AgentStreamingContextValue = {
  isAwaitingAgentEvent: false,
  isStreaming: false,
  isCompacting: false,
  lastAgentRunKey: null,
  userMessageEntries: [],
  agentRunEntries: [],
}

export const AgentStreamingContext = React.createContext<AgentStreamingContextValue>(DEFAULT_VALUE)
