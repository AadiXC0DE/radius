import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import type { ChatMessage } from '@inspector/contracts'
import React from 'react'
import { createRoot } from 'react-dom/client'

import { CHAT_PAGE, type ChatPageSnapshot } from '@shared/internal-pages/contracts/chat'
import { parseChatPageUrl } from '@shared/chat/chat-url'
import { useContentViewPage } from '@renderer/lib/internal-pages/use-content-view-page'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

initSentryRenderer()

document.documentElement.dataset.page = 'chat'

type PendingUserMessage = {
  id: string
  text: string
  createdAt: number
}

type RenderedChatMessage = {
  id: string
  role: ChatMessage['role']
  text: string
  createdAt?: number
  pending: boolean
}

function createClientMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function getMessageText(message: ChatMessage): string {
  const textParts: string[] = []
  for (const part of message.parts ?? []) {
    if (part?.type === 'text' && typeof (part as { text?: unknown }).text === 'string') {
      textParts.push((part as { text: string }).text)
    }
  }
  return textParts.join('\n')
}

function messageCreatedAt(message: ChatMessage): number | undefined {
  const metadata = message.metadata as { createdAt?: unknown } | undefined
  return typeof metadata?.createdAt === 'number' ? metadata.createdAt : undefined
}

function ChatInternalPage() {
  const chatId = React.useMemo(() => parseChatPageUrl(window.location.href), [])
  const [snapshot, setSnapshot] = React.useState<ChatPageSnapshot | null>(null)
  const [draft, setDraft] = React.useState('')
  const [pendingUserMessages, setPendingUserMessages] = React.useState<PendingUserMessage[]>([])
  const dispatchedSeedRef = React.useRef<string | null>(null)
  const { post } = useContentViewPage(CHAT_PAGE, {
    'chat:snapshot': (payload) => {
      if (payload.route.chatId !== chatId) return
      setSnapshot(payload)
      if (payload.composer?.draft) {
        setDraft((current) => current || payload.composer?.draft || '')
      }
    },
  })

  React.useEffect(() => {
    post('chat:command', { type: 'ready', chatId })
  }, [chatId, post])

  const submitText = React.useCallback((value: string, options?: { htmlContent?: string }) => {
    const trimmed = value.trim()
    if (!chatId || !trimmed || snapshot?.session?.isStreaming) return
    const clientMessageId = createClientMessageId()
    setPendingUserMessages((current) => [
      ...current,
      {
        id: clientMessageId,
        text: trimmed,
        createdAt: Date.now(),
      },
    ])
    setDraft('')
    post('chat:command', {
      type: 'send',
      chatId,
      clientMessageId,
      text: trimmed,
      ...(options?.htmlContent ? { htmlContent: options.htmlContent } : {}),
    })
  }, [chatId, post, snapshot?.session?.isStreaming])

  React.useEffect(() => {
    const seed = snapshot?.composer?.pendingSeed
    const key = seed && chatId ? `${chatId}:${seed.prompt}:${seed.htmlContent ?? ''}` : null
    if (!seed || !key || dispatchedSeedRef.current === key) return
    dispatchedSeedRef.current = key
    submitText(seed.prompt, { htmlContent: seed.htmlContent })
  }, [chatId, snapshot?.composer?.pendingSeed, submitText])

  const state = snapshot?.route ?? null
  const renderedMessages = React.useMemo(() => {
    const confirmedMessages = snapshot?.session?.messages ?? []
    const confirmedTexts = new Set<string>()
    const messages: RenderedChatMessage[] = []
    for (const message of confirmedMessages) {
      const text = getMessageText(message)
      if (!text.trim()) continue
      if (message.role === 'user') confirmedTexts.add(text)
      messages.push({
        id: message.id,
        role: message.role,
        text,
        createdAt: messageCreatedAt(message),
        pending: false,
      })
    }
    for (const message of pendingUserMessages) {
      if (confirmedTexts.has(message.text)) continue
      messages.push({
        id: message.id,
        role: 'user',
        text: message.text,
        createdAt: message.createdAt,
        pending: true,
      })
    }
    return messages
  }, [pendingUserMessages, snapshot?.session?.messages])

  return (
    <main className="internal-chat-page">
      <section className="internal-chat-page__scroll">
        <h1 className="internal-chat-page__title">
          {state?.exists ? state.label || 'Inspector Agent' : 'Chat not found'}
        </h1>
        <p className="internal-chat-page__status">
          {state?.exists
            ? snapshot?.session?.isStreaming
              ? 'Agent is working.'
              : renderedMessages.length > 0
                ? 'Ready.'
                : 'Start the conversation in this tab.'
            : chatId
              ? 'This URL points to a chat id that is not in the local conversation index.'
              : 'This chat URL is missing an id parameter.'}
        </p>
        <div className="internal-chat-page__messages">
          {renderedMessages.map((message) => (
            <article
              className={[
                'internal-chat-page__message',
                message.role === 'user'
                  ? 'internal-chat-page__message--user'
                  : 'internal-chat-page__message--assistant',
                message.pending ? 'internal-chat-page__message--pending' : '',
              ].filter(Boolean).join(' ')}
              key={message.id}
            >
              {message.text}
            </article>
          ))}
        </div>
      </section>
      {state?.exists && chatId ? (
        <form
          className="internal-chat-page__composer"
          onSubmit={(event) => {
            event.preventDefault()
            submitText(draft)
          }}
        >
          <textarea
            aria-label="Chat message"
            className="internal-chat-page__textarea"
            disabled={snapshot?.session?.isStreaming}
            onChange={(event) => {
              const value = event.currentTarget.value
              setDraft(value)
              post('chat:command', { type: 'set-draft', chatId, value })
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                submitText(draft)
              }
            }}
            placeholder={snapshot?.session?.isStreaming ? 'Agent is working...' : 'Message Inspector'}
            rows={1}
            value={draft}
          />
          <button
            className="internal-chat-page__send"
            disabled={!draft.trim() || snapshot?.session?.isStreaming}
            type="submit"
          >
            Send
          </button>
          <button
            className="internal-chat-page__panel"
            type="button"
            onClick={() => post('chat:command', { type: 'open-side-panel', chatId })}
          >
            Panel
          </button>
        </form>
      ) : null}
    </main>
  )
}

const appElement = document.getElementById('app')
if (!appElement) {
  throw new Error('Missing #app root for chat internal page')
}

createRoot(appElement).render(
  <React.StrictMode>
    <SentryErrorBoundary boundaryName="internal-page-chat">
      <ChatInternalPage />
    </SentryErrorBoundary>
  </React.StrictMode>,
)
