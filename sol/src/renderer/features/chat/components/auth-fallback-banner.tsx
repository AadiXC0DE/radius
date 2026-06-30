/**
 * AuthFallbackBanner — transient hover banner shown above the chat input
 * when the host reports that inference provider auth is missing or needs
 * attention.
 *
 * Uses the shared chat status banner shell so this keeps only the auth
 * copy and action wiring. Mounted by `ChatSurfaceLayout` in the banners
 * slot above `ChatInput`.
 */

import * as React from 'react'

import type { BrowserShellChatAuthFallbackPayload } from '@shared/chat/contracts'

import { ChatStatusBanner, ChatStatusBannerAction } from './chat-status-banner'

interface AuthFallbackBannerProps {
  payload: BrowserShellChatAuthFallbackPayload | null
  onDismiss: () => void
  onOpenSettings: () => void
}

export function AuthFallbackBanner({
  payload,
  onDismiss,
  onOpenSettings,
}: AuthFallbackBannerProps) {
  const title = payload?.reason === 'anonymous-limit-exhausted'
    ? 'Codex auth needed to continue'
    : 'Codex auth needed'
  const message = payload?.reason === 'anonymous-limit-exhausted'
    ? 'Open Settings and check your Codex config or run codex login.'
    : 'Set up your Codex config or run codex login before starting this chat.'

  return (
    <ChatStatusBanner
      show={!!payload}
      bannerKey="auth-fallback-banner"
      onDismiss={onDismiss}
    >
      <div className="flex flex-col gap-3 px-4 pb-4 pt-4">
        <div className="min-w-0 pr-8">
          <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {title}
          </div>
          <div className="mt-1 text-sm leading-snug text-neutral-500 dark:text-neutral-400">
            {message}
          </div>
        </div>
        <div className="flex justify-end">
          <ChatStatusBannerAction onClick={onOpenSettings}>
            Open settings
          </ChatStatusBannerAction>
        </div>
      </div>
    </ChatStatusBanner>
  )
}
