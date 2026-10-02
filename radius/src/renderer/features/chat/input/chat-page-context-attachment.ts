import * as React from 'react'
import type { ChatInputAttachmentsFeature } from '@inspector/chat-ui'
import type { ChatPageContextSeed } from '@shared/chat/chat-page-context'
import { BrowserShellTabFavicon } from './browser-shell-tab-favicon'
import { hostnameOrUrl } from './browser-shell-url-labels'

export function withPageContextAttachment(
  base: ChatInputAttachmentsFeature | false,
  page: ChatPageContextSeed['page'] | null,
  onRemove: (id: string) => void,
): ChatInputAttachmentsFeature | false {
  if (!page) return base
  const id = `page-context:${page.id}`
  return {
    ...(base || {}),
    items: [{
      id,
      kind: 'page',
      title: page.label,
      subtitle: hostnameOrUrl(page.url),
      countsForSubmit: false,
      icon: React.createElement(BrowserShellTabFavicon, {
        favicon: page.favicon,
        imageClassName: 'h-6 w-6 rounded-md',
        fallbackClassName: 'h-6 w-6 text-blue-500',
      }),
    }, ...(base ? base.items : [])],
    onRemove: (attachmentId) => {
      if (attachmentId === id) onRemove(page.id)
      else if (base) base.onRemove?.(attachmentId)
    },
  }
}
