import { createChatInputExtensions } from '@inspector/chat-ui/composer'

import { BrowserShellMentionNode } from './browser-shell-mention-node'
import { type BrowserShellMentionTab } from './browser-shell-mention-tabs'
import {
  createBrowserShellSlashCommandSuggestion,
  slashCommandSuggestion,
  type GetSlashCommandProvider,
} from './browser-shell-skill-suggestion'
import { createBrowserTabMentionSuggestion } from './browser-shell-tab-mention-suggestion'

export const DEFAULT_BROWSER_SHELL_CHAT_PLACEHOLDER = 'Plan, @ for context, / for skills, ...'

export type CreateBrowserShellChatInputExtensionsOptions = {
  placeholder?: string
  enableSlashCommands?: boolean
  enableBrowserTabMentions?: boolean
  getMentionTabs?: () => readonly BrowserShellMentionTab[]
  /** Tab ids in the active split; surfaces the "This split (N)" synthetic mention. */
  getSplitTabIds?: () => readonly number[]
  /**
   * Called after the user picks the currently active tab from the `@`
   * suggestion menu. The chat surface uses this to clear a dismissed
   * current-tab card so it reappears above the composer.
   */
  onActiveTabMentioned?: () => void
  /**
   * Called as keyboard or pointer selection moves through the `@` tab
   * suggestion menu, so browser chrome can mirror the previewed tab.
   */
  onMentionTabPreviewChange?: (tabId: number | null) => void
  /**
   * Current runtime provider, read at `/` menu open time. Surfaces provider
   * slash commands (e.g. Claude Code's /compact) alongside skills.
   */
  getSlashCommandProvider?: GetSlashCommandProvider
}

export function createBrowserShellChatInputExtensions(
  options: CreateBrowserShellChatInputExtensionsOptions = {},
): ReturnType<typeof createChatInputExtensions> {
  const {
    placeholder = DEFAULT_BROWSER_SHELL_CHAT_PLACEHOLDER,
    enableSlashCommands = true,
    enableBrowserTabMentions = true,
    getMentionTabs,
    getSplitTabIds,
    onActiveTabMentioned,
    onMentionTabPreviewChange,
    getSlashCommandProvider,
  } = options

  return createChatInputExtensions({
    placeholder,
    slashCommandSuggestion: enableSlashCommands
      ? getSlashCommandProvider
        ? createBrowserShellSlashCommandSuggestion(getSlashCommandProvider)
        : slashCommandSuggestion
      : undefined,
    mentionSuggestion: enableBrowserTabMentions
      ? createBrowserTabMentionSuggestion(
          getMentionTabs,
          getSplitTabIds,
          onActiveTabMentioned,
          onMentionTabPreviewChange,
        )
      : undefined,
    mentionNodeView: BrowserShellMentionNode,
    enableSlashCommands,
  })
}
