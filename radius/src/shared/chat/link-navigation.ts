import {
  buildRadiusCoreFileViewerPageUrl,
  parseLocalFileReferenceUrl,
  resolveInternalPageAlias,
  type FileViewerPageUrlPayload,
} from '../internal-pages/urls'
import { parseRadiusCoreSurfaceUrl } from '../radius-core-surfaces'

export type ChatLinkNavigationKind = 'external-tab' | 'internal-split'

export interface ChatLinkNavigationTarget {
  kind: ChatLinkNavigationKind
  url: string
}

export function resolveChatFileReference(
  rawHref: string,
  options: { workspacePath?: string } = {},
): FileViewerPageUrlPayload | null {
  const href = rawHref.trim()
  if (!href || href.startsWith('#') || href.startsWith('?')) return null
  const anchor = /#L(\d+)(?:C(\d+))?(?:-L\d+)?$/u.exec(href)
  const pathHref = anchor ? href.slice(0, anchor.index) : href
  let reference = parseLocalFileReferenceUrl(pathHref)
  if (!reference) {
    const workspacePath = options.workspacePath?.trim()
    if (!workspacePath?.startsWith('/')) return null
    const hasScheme = /^[a-z][a-z\d+.-]*:/iu.test(pathHref)
    const isFilenameWithLocation = /^[^/?#:]+\.[^/?#:]+:\d+(?::\d+)?$/u.test(pathHref)
    if (hasScheme && !isFilenameWithLocation) return null
    const base = new URL('file:///')
    base.pathname = `${workspacePath.replace(/\/+$/u, '').split('/').map(encodeURIComponent).join('/')}/`
    reference = parseLocalFileReferenceUrl(new URL(`./${pathHref}`, base).href)
  }
  if (!reference || !anchor) return reference
  const line = Number(anchor[1])
  const column = Number(anchor[2])
  return {
    ...reference,
    line: reference.line ?? (Number.isSafeInteger(line) && line > 0 ? line : null),
    column: reference.column ?? (Number.isSafeInteger(column) && column > 0 ? column : null),
  }
}

export function resolveChatLinkNavigationTarget(
  rawHref: string,
  options: { workspacePath?: string } = {},
): ChatLinkNavigationTarget | null {
  const href = rawHref.trim()
  if (!href || href.startsWith('#')) return null

  const localFileReference = resolveChatFileReference(href, options)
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
