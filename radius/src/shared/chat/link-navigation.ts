import {
  buildRadiusCoreFileViewerPageUrl,
  parseLocalFileReferenceUrl,
  resolveInternalPageAlias,
} from '../internal-pages/urls'
import { parseRadiusCoreSurfaceUrl } from '../radius-core-surfaces'

export type ChatLinkNavigationKind = 'external-tab' | 'internal-split'

export interface ChatLinkNavigationTarget {
  kind: ChatLinkNavigationKind
  url: string
}

export function resolveChatLinkNavigationTarget(
  rawHref: string,
  options: { workspacePath?: string } = {},
): ChatLinkNavigationTarget | null {
  const href = rawHref.trim()
  if (!href || href.startsWith('#')) return null

  const localFileReference = parseLocalFileReferenceUrl(href)
  if (localFileReference) {
    return {
      kind: 'internal-split',
      url: buildRadiusCoreFileViewerPageUrl({
        ...localFileReference,
        workspacePath: localFileReference.workspacePath ?? options.workspacePath,
      }),
    }
  }

  const normalizedUrl = resolveInternalPageAlias(href)
  try {
    const url = new URL(normalizedUrl)
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return { kind: 'external-tab', url: normalizedUrl }
    }
    if (
      url.protocol === 'radius:' ||
      url.protocol === 'chrome:' ||
      url.protocol === 'about:' ||
      parseRadiusCoreSurfaceUrl(normalizedUrl)
    ) {
      return { kind: 'internal-split', url: normalizedUrl }
    }
  } catch {
    return null
  }

  return null
}
