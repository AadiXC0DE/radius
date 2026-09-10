import { resolveChatFileReference } from '@shared/chat/link-navigation'
import { parseFileViewerPageUrl } from '@shared/internal-pages/urls'
import type { BrowserShellReadTextFileRequest, BrowserShellReadTextFileResponse } from '@shared/files/contracts'

export function resolveMarkdownImageSource(
  source: string,
  workspacePath: string | undefined,
  readTextFile?: (request: BrowserShellReadTextFileRequest) => Promise<BrowserShellReadTextFileResponse>,
): string | null | Promise<string | null> {
  const trimmedSource = source.trim()
  if (/^(?:https?:|blob:|radius-file-preview:)/iu.test(trimmedSource) || trimmedSource.startsWith('//')) {
    return trimmedSource
  }
  if (/^data:image\//iu.test(trimmedSource)) return trimmedSource
  const reference = parseFileViewerPageUrl(trimmedSource)
    ?? resolveChatFileReference(trimmedSource, { workspacePath })
  if (!reference || !readTextFile) return null
  return readTextFile({ path: reference.filePath })
    .then((response) => response.success && response.previewKind === 'image' ? response.previewUrl : null)
    .catch(() => null)
}
