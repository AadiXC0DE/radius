import * as React from 'react'

import { ChatSidePanelContent } from './chat-side-panel-content'

const LegacyChatSidePanel = React.lazy(async () => {
  const module = await import('./legacy-chat-side-panel')
  return { default: module.LegacyChatSidePanel }
})

/**
 * Native windows mount only the intentional Chromium-backed Chat content.
 * The legacy header, shortcuts, and transition code stay in a fallback-only
 * lazy chunk and are never instantiated by the AppKit shell.
 */
export function ChatSidePanel({ nativeChrome = false }: { nativeChrome?: boolean }) {
  if (nativeChrome) return <ChatSidePanelContent fadeOutContent={false} />
  return (
    <React.Suspense fallback={null}>
      <LegacyChatSidePanel />
    </React.Suspense>
  )
}
