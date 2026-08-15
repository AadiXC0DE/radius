import { parseProjectSettingsPageUrl } from '@shared/internal-pages/urls'

import {
  getProjectSettingsPageFaviconDataUri,
  type BrowserTabFaviconTheme,
} from './chat-page-favicon'
import type { BrowserTabDisplayMetadata } from './browser-tab-display-metadata'

export const PROJECT_SETTINGS_TAB_TITLE = 'Project Settings'

function projectNameFromPath(projectPath: string): string {
  return projectPath.split(/[\\/]/).filter(Boolean).pop() || projectPath
}

export function deriveProjectSettingsTabDisplayMetadata(
  rawUrl: string | undefined | null,
  options: { faviconTheme?: BrowserTabFaviconTheme | null } = {},
): BrowserTabDisplayMetadata | null {
  const page = parseProjectSettingsPageUrl(rawUrl)
  if (!page) return null

  return {
    displayTitle: PROJECT_SETTINGS_TAB_TITLE,
    faviconOverride: getProjectSettingsPageFaviconDataUri(options.faviconTheme),
    faviconTheme: options.faviconTheme ?? null,
    hoverPreviewText: page.projectLabel || projectNameFromPath(page.projectPath),
  }
}
