export const BROWSER_SHELL_MENTION_PATHS = {
  skill: 'skill',
  browserTab: 'browser-tab',
  tabGroup: 'tab-group',
  allTabs: 'all-tabs',
  webUrl: 'web-url',
} as const

export type BrowserShellMentionPath =
  (typeof BROWSER_SHELL_MENTION_PATHS)[keyof typeof BROWSER_SHELL_MENTION_PATHS]

/**
 * Mention paths whose `path` field is NOT a filesystem-relative path.
 * The prompt builder uses this to skip its `fs.readFile` lookup.
 *
 * Tab/tab-group/all-tabs mentions still flow through the descriptor
 * pipeline — they are routed via the content-fetch controller in main
 * rather than being read from disk.
 */
export const NON_FILESYSTEM_MENTION_PATHS: ReadonlySet<string> = new Set([
  BROWSER_SHELL_MENTION_PATHS.browserTab,
  BROWSER_SHELL_MENTION_PATHS.tabGroup,
  BROWSER_SHELL_MENTION_PATHS.allTabs,
  BROWSER_SHELL_MENTION_PATHS.webUrl,
])

/**
 * Mention paths that resolve to a tab attachment (single tab, group, or
 * "all open tabs"). Used by the chat-send pipeline to partition the
 * descriptor list into file mentions vs tab attachments.
 */
export const TAB_ATTACHMENT_MENTION_PATHS: ReadonlySet<string> = new Set([
  BROWSER_SHELL_MENTION_PATHS.browserTab,
  BROWSER_SHELL_MENTION_PATHS.tabGroup,
  BROWSER_SHELL_MENTION_PATHS.allTabs,
])

/**
 * Map mention path → MentionContextDescriptor.kind discriminator. Keeps
 * the mapping in one place so consumers can route on `kind` instead of
 * string-matching `path`.
 */
export function mentionKindForPath(
  path: string,
): 'file' | 'browser-tab' | 'tab-group' | 'all-tabs' | 'skill' | 'web-url' {
  switch (path) {
    case BROWSER_SHELL_MENTION_PATHS.browserTab:
      return 'browser-tab'
    case BROWSER_SHELL_MENTION_PATHS.tabGroup:
      return 'tab-group'
    case BROWSER_SHELL_MENTION_PATHS.allTabs:
      return 'all-tabs'
    case BROWSER_SHELL_MENTION_PATHS.skill:
      return 'skill'
    case BROWSER_SHELL_MENTION_PATHS.webUrl:
      return 'web-url'
    default:
      return 'file'
  }
}
