import type { BrowserTabDisplayMetadata } from './browser-tab-display-metadata'
import {
  CLAUDE_CODE_TAB_FAVICON_DATA_URI,
  getTerminalPageFaviconDataUri,
  type BrowserTabFaviconTheme,
} from './chat-page-favicon'
import type { TerminalTabDisplayState } from '../../terminal/terminal-tab-display-store'
import type { TerminalPopoutPageUrlPayload } from '../../../../shared/internal-pages/urls'
import { parseTerminalPopoutPageUrl } from '../../../../shared/internal-pages/urls'

type TerminalTabDisplayMetadataOptions = {
  cwd?: string | null
  sessionProjectPath?: string | null
  faviconTheme?: BrowserTabFaviconTheme | null
  terminalDisplay?: TerminalTabDisplayState | null
}

function lastPathSegment(path: string | null | undefined): string | null {
  const normalized = path?.trim().replace(/\/+$/, '')
  if (!normalized) return null

  const segments = normalized.split('/').filter(Boolean)
  return segments.at(-1) ?? null
}

function normalizePathForCompare(path: string | null | undefined): string | null {
  const normalized = path?.trim().replace(/\/+$/, '')
  return normalized || null
}

function getTerminalContextLabel(
  payload: TerminalPopoutPageUrlPayload | null,
  cwd?: string | null,
  sessionProjectPath?: string | null,
): string | null {
  if (!payload) return null

  const normalizedCwd = normalizePathForCompare(cwd)
  if (normalizedCwd) {
    const normalizedProjectPath = normalizePathForCompare(sessionProjectPath)
    if (
      payload.allowHomeDirectory &&
      !payload.projectPath?.trim() &&
      normalizedProjectPath &&
      normalizedCwd === normalizedProjectPath
    ) {
      return 'Home'
    }

    return lastPathSegment(normalizedCwd)
  }

  const projectLabel = payload.projectLabel?.trim()
  if (projectLabel) return projectLabel

  const folderLabel = lastPathSegment(payload.projectPath)
  if (folderLabel) return folderLabel

  return payload.allowHomeDirectory ? 'Home' : null
}

export function deriveTerminalTabDisplayMetadata(
  rawUrl: string | undefined | null,
  options: TerminalTabDisplayMetadataOptions = {},
): BrowserTabDisplayMetadata | null {
  const payload = parseTerminalPopoutPageUrl(rawUrl)
  return deriveTerminalTabDisplayMetadataForPayload(payload, options)
}

export function deriveTerminalTabDisplayMetadataForTab(tab: {
  displayTitle?: string | null
  displayTitleSource?: string | null
  url?: string | null
}, options: TerminalTabDisplayMetadataOptions = {}): BrowserTabDisplayMetadata | null {
  const metadata = deriveTerminalTabDisplayMetadata(tab.url, options)
  if (!metadata) return null

  // A live OSC title from the terminal page wins over whatever terminal
  // title the tab already carries (which is just an earlier derivation).
  if (options.terminalDisplay?.title?.trim()) return metadata

  const displayTitle = tab.displayTitle?.trim()
  if (tab.displayTitleSource !== 'terminal' || !displayTitle) return metadata

  return {
    ...metadata,
    displayTitle,
  }
}

export function deriveTerminalTabDisplayMetadataForPayload(
  payload: TerminalPopoutPageUrlPayload | null,
  options: TerminalTabDisplayMetadataOptions = {},
): BrowserTabDisplayMetadata | null {
  if (!payload) return null

  const contextLabel = getTerminalContextLabel(payload, options.cwd, options.sessionProjectPath)
  const oscTitle = options.terminalDisplay?.title?.trim() || null
  return {
    displayTitle: oscTitle ?? contextLabel ?? 'Terminal',
    displayTitleSource: oscTitle ? 'terminal-osc' : 'terminal',
    faviconOverride: options.terminalDisplay?.claudeCode === true
      ? CLAUDE_CODE_TAB_FAVICON_DATA_URI
      : getTerminalPageFaviconDataUri(options.faviconTheme),
  }
}

/**
 * Overlays live terminal display state onto a chat tab's metadata for the
 * fullscreen-dock case: the tab is a chat page, but the terminal dock covers
 * it, so the foreground app owns the tab's title and favicon.
 */
export function applyTerminalDisplayToTabMetadata(
  metadata: BrowserTabDisplayMetadata | null,
  terminalDisplay: TerminalTabDisplayState | null | undefined,
): BrowserTabDisplayMetadata | null {
  if (!metadata) return metadata
  const oscTitle = terminalDisplay?.title?.trim() || null
  const claudeCode = terminalDisplay?.claudeCode === true
  if (!oscTitle && !claudeCode) return metadata

  return {
    ...metadata,
    ...(oscTitle ? { displayTitle: oscTitle, displayTitleSource: 'terminal-osc' as const } : {}),
    ...(claudeCode ? { faviconOverride: CLAUDE_CODE_TAB_FAVICON_DATA_URI } : {}),
  }
}
