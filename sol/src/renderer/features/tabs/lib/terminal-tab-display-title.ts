import type { BrowserTabDisplayMetadata } from './browser-tab-display-metadata'
import { TERMINAL_PAGE_FAVICON_DATA_URI } from './chat-page-favicon'
import type { TerminalPopoutPageUrlPayload } from '../../../../shared/internal-pages/urls'
import { parseTerminalPopoutPageUrl } from '../../../../shared/internal-pages/urls'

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
): BrowserTabDisplayMetadata | null {
  const payload = parseTerminalPopoutPageUrl(rawUrl)
  return deriveTerminalTabDisplayMetadataForPayload(payload)
}

export function deriveTerminalTabDisplayMetadataForTab(tab: {
  displayTitle?: string | null
  displayTitleSource?: string | null
  url?: string | null
}): BrowserTabDisplayMetadata | null {
  const metadata = deriveTerminalTabDisplayMetadata(tab.url)
  if (!metadata) return null

  const displayTitle = tab.displayTitle?.trim()
  if (tab.displayTitleSource !== 'terminal' || !displayTitle) return metadata

  return {
    ...metadata,
    displayTitle,
  }
}

export function deriveTerminalTabDisplayMetadataForPayload(
  payload: TerminalPopoutPageUrlPayload | null,
  options: {
    cwd?: string | null
    sessionProjectPath?: string | null
  } = {},
): BrowserTabDisplayMetadata | null {
  if (!payload) return null

  const contextLabel = getTerminalContextLabel(payload, options.cwd, options.sessionProjectPath)
  return {
    displayTitle: contextLabel ?? 'Terminal',
    displayTitleSource: 'terminal',
    faviconOverride: TERMINAL_PAGE_FAVICON_DATA_URI,
  }
}
