import {
  buildFileViewerPageUrl,
  buildRadiusCoreFileViewerPageUrl,
  parseFileViewerPageUrl,
  type FileViewerPageUrlPayload,
} from '@shared/internal-pages/urls'
import { RADIUS_CORE_EXTENSION_ID } from '@shared/radius-core-surfaces'
import { resolveChatLinkNavigationTarget } from '@shared/chat/link-navigation'

export type FileViewerLabTarget = {
  id: string
  label: string
  description: string
  producedValue: string
  launchUrl: string
  payload: FileViewerPageUrlPayload | null
}

export type FileViewerLabInput = {
  filePath: string
  workspacePath?: string | null
  line?: number | null
  column?: number | null
  missingPath?: string | null
}

function positiveInteger(value: number | null | undefined): number | null {
  return Number.isSafeInteger(value) && (value ?? 0) > 0 ? value as number : null
}

function routingSuffix(line: number | null, column: number | null): string {
  if (line === null) return ''
  return column === null ? `:${line}` : `:${line}:${column}`
}

function encodeAbsolutePath(filePath: string): string {
  return filePath
    .split('/')
    .map((segment, index) => index === 0 ? '' : encodeURIComponent(segment))
    .join('/')
}

function fileUrlForPayload(payload: FileViewerPageUrlPayload): string {
  const url = new URL('file:///')
  url.pathname = payload.filePath
  const line = positiveInteger(payload.line)
  const column = positiveInteger(payload.column)
  if (line !== null) url.searchParams.set('line', String(line))
  if (column !== null) url.searchParams.set('column', String(column))
  return url.toString()
}

function extensionLocalReference(payload: FileViewerPageUrlPayload): string {
  const line = positiveInteger(payload.line)
  const column = positiveInteger(payload.column)
  return `chrome-extension://${RADIUS_CORE_EXTENSION_ID}${encodeAbsolutePath(payload.filePath)}${routingSuffix(line, column)}`
}

function target(
  id: string,
  label: string,
  description: string,
  producedValue: string,
  launchUrl = producedValue,
): FileViewerLabTarget {
  return {
    id,
    label,
    description,
    producedValue,
    launchUrl,
    payload: parseFileViewerPageUrl(launchUrl),
  }
}

export function buildFileViewerLabTargets(input: FileViewerLabInput): FileViewerLabTarget[] {
  const filePath = input.filePath.trim()
  const workspacePath = input.workspacePath?.trim() || null
  const line = positiveInteger(input.line)
  const column = positiveInteger(input.column)
  const payload: FileViewerPageUrlPayload = {
    filePath,
    line,
    column,
    workspacePath,
  }
  const rawAbsoluteReference = `${filePath}${routingSuffix(line, column)}`
  const encodedAbsoluteReference = `${encodeAbsolutePath(filePath)}${routingSuffix(line, column)}`
  const rawFileUrl = fileUrlForPayload(payload)
  const chatAbsoluteTarget = resolveChatLinkNavigationTarget(rawAbsoluteReference, {
    workspacePath: workspacePath ?? undefined,
  })
  const chatFileUrlTarget = resolveChatLinkNavigationTarget(rawFileUrl, {
    workspacePath: workspacePath ?? undefined,
  })
  const noWorkspacePayload: FileViewerPageUrlPayload = { filePath, line, column }
  const missingPath = input.missingPath?.trim()

  return [
    target(
      'chat-absolute-reference',
      'Chat markdown: absolute path',
      'The assistant emits /absolute/path:line:column and chat routing supplies the workspace.',
      rawAbsoluteReference,
      chatAbsoluteTarget?.url ?? rawAbsoluteReference,
    ),
    target(
      'chat-file-url',
      'Chat markdown: file URL',
      'The assistant emits a file:// URL and chat routing converts it to the internal viewer.',
      rawFileUrl,
      chatFileUrlTarget?.url ?? rawFileUrl,
    ),
    target(
      'encoded-absolute-reference',
      'Encoded absolute reference',
      'Exercises spaces, percent escapes, and path suffix parsing before URL decoding.',
      encodedAbsoluteReference,
      resolveChatLinkNavigationTarget(encodedAbsoluteReference, {
        workspacePath: workspacePath ?? undefined,
      })?.url ?? encodedAbsoluteReference,
    ),
    target(
      'radius-alias',
      'User-facing Radius alias',
      'The stable address-bar and persisted-session representation.',
      buildFileViewerPageUrl(payload),
    ),
    target(
      'extension-surface',
      'Radius Core extension surface',
      'The executable first-party surface URL produced by file and tool affordances.',
      buildRadiusCoreFileViewerPageUrl(payload),
    ),
    target(
      'extension-local-reference',
      'Legacy extension-local file reference',
      'Exercises compatibility parsing for an absolute path carried directly by the extension origin.',
      extensionLocalReference(payload),
    ),
    target(
      'without-workspace',
      'Canonical viewer without workspace',
      'Uses the selected file parent as the tree root and starts with the tree closed.',
      buildRadiusCoreFileViewerPageUrl(noWorkspacePayload),
    ),
    ...(missingPath
      ? [target(
          'missing-file',
          'Missing file',
          'Exercises the not-found error state while retaining workspace context.',
          buildRadiusCoreFileViewerPageUrl({
            filePath: missingPath,
            workspacePath,
          }),
        )]
      : []),
  ]
}
