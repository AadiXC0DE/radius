import * as React from 'react'

import { ChatConversationsProvider } from '@renderer/features/chat/context/chat-conversations-context'
import { ChatPanelProvider } from '@renderer/features/chat/context/chat-panel-context'
import { BrowserShellChatHostProvider } from '@renderer/features/chat/host/browser-shell-chat-host'
import { BrowserRendererBaseProviders } from './browser-renderer-base-providers'

/**
 * Shared browser-renderer application services. Native and compatibility
 * roots deliberately compose these providers independently so switching the
 * renderer root cannot leave React shell presentation mounted behind AppKit.
 */
export function BrowserRendererProviders({ children }: { children: React.ReactNode }) {
  return (
    <BrowserRendererBaseProviders>
      <BrowserShellChatHostProvider>
        <ChatConversationsProvider>
          <ChatPanelProvider>
            {children}
          </ChatPanelProvider>
        </ChatConversationsProvider>
      </BrowserShellChatHostProvider>
    </BrowserRendererBaseProviders>
  )
}
