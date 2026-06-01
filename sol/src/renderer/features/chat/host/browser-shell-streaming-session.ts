import {
  StreamingSessionServiceImpl,
  type StreamingSessionServiceOptions,
} from '@inspector/chat-core'
import type { ChatMessage, ChatMessageMetadata } from '@inspector/contracts'
import { noopTitleGenerator } from '@inspector/contracts'
import { browserShellChatTelemetry } from '@renderer/lib/observability/chat-telemetry'

import { browserShellChatTransport } from '../transport/browser-shell-chat-transport'
import { webMessageBuilder } from '../transport/web-message-builder'

const streamingServiceOptions: StreamingSessionServiceOptions<ChatMessage, ChatMessageMetadata> = {
  transport: browserShellChatTransport,
  hostCapabilities: {},
  messageBuilder: webMessageBuilder,
  telemetry: browserShellChatTelemetry,
  titleGenerator: noopTitleGenerator,
}

export const BrowserShellStreamingSessionService = new StreamingSessionServiceImpl<ChatMessage, ChatMessageMetadata>(
  streamingServiceOptions,
)
