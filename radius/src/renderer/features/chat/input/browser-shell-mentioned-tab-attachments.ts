import * as React from 'react'

import type { ChatInputAttachmentItem } from '@inspector/chat-ui'

import {
  extractMentionContextsFromJSON,
  partitionMentionContexts,
} from './browser-shell-mention-context'
import { BROWSER_SHELL_MENTION_PATHS } from './browser-shell-mention-paths.ts'
import { BrowserShellTabFavicon } from './browser-shell-tab-favicon'
import { hostnameOrUrl } from './browser-shell-url-labels'

const MENTIONED_TAB_ATTACHMENT_ID_PREFIX = 'mentioned-tab:'

function attachmentIdForTabMention(tabId: string): string {
  return `${MENTIONED_TAB_ATTACHMENT_ID_PREFIX}${tabId}`
}

function tabIdFromAttachmentId(attachmentId: string): string | null {
  if (!attachmentId.startsWith(MENTIONED_TAB_ATTACHMENT_ID_PREFIX)) return null
  return attachmentId.slice(MENTIONED_TAB_ATTACHMENT_ID_PREFIX.length)
}

export function isMentionedTabAttachmentId(attachmentId: string): boolean {
  return tabIdFromAttachmentId(attachmentId) !== null
}

export function buildMentionedTabAttachmentItems(
  editorDoc: unknown,
  options: { excludeTabId?: number | null; excludeTabIds?: readonly number[] } = {},
): ChatInputAttachmentItem[] {
  const { tabMentions } = partitionMentionContexts(extractMentionContextsFromJSON(editorDoc))
  const excludedTabIds = new Set<string>()
  if (options.excludeTabId != null) excludedTabIds.add(`tab:${options.excludeTabId}`)
  for (const tabId of options.excludeTabIds ?? []) {
    excludedTabIds.add(`tab:${tabId}`)
  }
  const seen = new Set<string>()

  return tabMentions.flatMap((mention) => {
    const tabId = mention.tabId ?? mention.id
    if (!tabId || excludedTabIds.has(tabId) || seen.has(tabId)) return []
    seen.add(tabId)

    const title = mention.label?.trim() || mention.url || 'Tab'
    return [
      {
        id: attachmentIdForTabMention(tabId),
        kind: 'page',
        title,
        subtitle: hostnameOrUrl(mention.url),
        icon: React.createElement(BrowserShellTabFavicon, {
          favicon: mention.favicon || undefined,
          imageClassName: 'h-6 w-6 rounded-md',
          fallbackClassName: 'h-6 w-6 text-blue-500',
        }),
      },
    ]
  })
}

export function removeMentionedTabFromEditor(editor: unknown, attachmentId: string): boolean {
  const tabId = tabIdFromAttachmentId(attachmentId)
  if (!tabId || !editor || typeof editor !== 'object') return false

  const tiptapEditor = editor as {
    state?: {
      doc?: {
        descendants?: (
          callback: (
            node: { type?: { name?: string }; attrs?: Record<string, unknown>; nodeSize?: number },
            pos: number,
          ) => boolean | void,
        ) => void
      }
    }
    chain?: () => {
      focus: () => {
        deleteRange: (range: { from: number; to: number }) => { run: () => void }
      }
    }
  }

  let range: { from: number; to: number } | null = null
  tiptapEditor.state?.doc?.descendants?.((node, pos) => {
    if (
      node.type?.name === 'mention' &&
      node.attrs?.path === BROWSER_SHELL_MENTION_PATHS.browserTab &&
      node.attrs?.id === tabId
    ) {
      range = { from: pos, to: pos + (node.nodeSize ?? 1) }
      return false
    }
    return true
  })

  if (!range) return false
  tiptapEditor.chain?.().focus().deleteRange(range).run()
  return true
}
