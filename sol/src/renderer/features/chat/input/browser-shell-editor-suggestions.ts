import { exitSuggestion } from '@tiptap/suggestion'

import { browserShellSkillSuggestionPluginKey } from './browser-shell-skill-suggestion'
import { browserTabMentionPluginKey } from './browser-shell-tab-mention-suggestion'

type BrowserShellSuggestionEditorHandle = {
  view?: Parameters<typeof exitSuggestion>[0]
}

/**
 * The chat composer suggestion menus are rendered through TipTap ReactRenderer
 * portals appended to document.body. When a composer submits, blurs, unmounts,
 * or is hidden while a suggestion is active, explicitly exit the TipTap
 * suggestion plugins so those body-level portals get their onExit cleanup.
 */
export function exitBrowserShellComposerSuggestions(editor: unknown): void {
  const view = (editor as BrowserShellSuggestionEditorHandle | null | undefined)?.view
  if (!view) return

  exitSuggestion(view, browserShellSkillSuggestionPluginKey)
  exitSuggestion(view, browserTabMentionPluginKey)
}
