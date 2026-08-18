/**
 * BrowserShellToolHostProvider — minimal `ToolHostContext` value for the
 * browser shell renderer.
 *
 * The browser shell has no native "open in editor" affordance and ships
 * without inspector-specific navigate/screenshot views. It wires the
 * permission approval flow:
 * `onPermissionReply` forwards the user's choice through the chat
 * preload bridge so each runner's permission router receives it.
 */

import * as React from 'react'
import { ExternalLink } from 'lucide-react'

// Subpath imports keep the renderer bundle scoped to the tools area; the
// chat-ui root barrel is reserved for cross-cutting starter symbols.
import { ToolHostProvider, type OpenInEditor, type RenderOpenInEditor, type ToolHostContextValue } from '@inspector/chat-ui/tools'
import { shimmerTextStyles } from '@inspector/chat-ui/styles'
import {
  buildRadiusCoreFileViewerPageUrl,
  parseFileViewerPageUrl,
  parseLocalFileReferenceUrl,
} from '@shared/internal-pages/urls'
import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'
import { runtimeCatalogForProvider } from '../runtime/browser-shell-runtime-provider-data'
import { useInspectorScreenshotData } from '../host/use-inspector-screenshot-data'

// Resolve screenshots filed to disk at ingestion back to bytes on demand. Stable
// module-level object so the context value (and the hook reference Container
// calls) keep a constant identity across renders.
const BROWSER_SHELL_INSPECTOR_TOOL_RENDERERS: ToolHostContextValue['inspector'] = {
  useInspectorScreenshotData,
}

// Brand id from the harness runtime catalog (settings preferences snapshot).
// Module-level so the context value keeps a constant identity; the catalogs
// object is module state read lazily per call.
const brandForProvider: NonNullable<ToolHostContextValue['brandForProvider']> = (provider) =>
  runtimeCatalogForProvider(provider as BrowserShellRuntimeProvider | undefined)?.brand

interface BrowserShellToolHostProviderProps {
  isStreaming: boolean
  workspacePath?: string
  onPlanReply?: ToolHostContextValue['onPlanReply']
  children: React.ReactNode
}

export function BrowserShellToolHostProvider({
  isStreaming,
  workspacePath,
  onPlanReply,
  children,
}: BrowserShellToolHostProviderProps) {
  const onPermissionReply = React.useCallback<
    NonNullable<ToolHostContextValue['onPermissionReply']>
  >((payload) => {
    return window.browserShell?.chatPermissionReply?.(payload)
      ?? Promise.resolve({
        ok: false as const,
        error: 'The Radius host is unavailable. Please try again.',
      })
  }, [])

  const openInEditor = React.useCallback<OpenInEditor>((filePath, options) => {
    const projectPath = projectPathForFile(filePath, options?.workspacePath, workspacePath)
    if (!projectPath) return

    void window.browserShell?.projectGit?.openFile({
      projectPath,
      filePath,
    })
  }, [workspacePath])

  const renderOpenInEditor = React.useCallback<RenderOpenInEditor>((filePath, options) => {
    const projectPath = projectPathForFile(filePath, options?.workspacePath, workspacePath)
    const className = options?.className ?? (
      options?.variant === 'button'
        ? 'inline-flex size-7 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-black/5 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-white/10 dark:hover:text-neutral-100'
        : 'truncate text-(--browser-chrome-icon) hover:text-(--chat-message-text)'
    )
    const label = options?.children ?? (
      options?.showLabel === false
        ? <ExternalLink className={options?.size === 'md' ? 'size-4' : 'size-3.5'} />
        : filePath
    )

    if (!projectPath) {
      return (
        <span className={className} title={filePath}>
          {label}
        </span>
      )
    }

    return (
      <button
        type="button"
        className={className}
        title={`Open ${filePath}`}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          void openInEditor(filePath, options)
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {label}
      </button>
    )
  }, [openInEditor, workspacePath])

  const normalizeMarkdownHref = React.useCallback((href: string) => {
    const localFileReference = parseLocalFileReferenceUrl(href)
    if (!localFileReference) return href
    return buildRadiusCoreFileViewerPageUrl({
      ...localFileReference,
      workspacePath: localFileReference.workspacePath ?? workspacePath,
    })
  }, [workspacePath])

  const fileLinkFromMarkdownHref = React.useCallback<NonNullable<ToolHostContextValue['fileLinkFromMarkdownHref']>>((
    href,
    normalizedHref,
  ) => {
    const fileReference =
      parseLocalFileReferenceUrl(href) ??
      parseFileViewerPageUrl(href) ??
      parseFileViewerPageUrl(normalizedHref)
    if (!fileReference) return null
    return {
      filePath: fileReference.filePath,
      line: fileReference.line,
    }
  }, [])

  const openMarkdownFileHref = React.useCallback<NonNullable<ToolHostContextValue['openMarkdownFileHref']>>((href) => {
    if (!window.contentViewPage) return false
    window.contentViewPage.postMessage('newtab:open-url-in-tab', { url: href })
    return true
  }, [])

  const value = React.useMemo<ToolHostContextValue>(
    () => ({
      isGlobalStreaming: isStreaming,
      brandForProvider,
      shimmerStyle: shimmerTextStyles,
      pendingMcpToolCalls: [],
      approvalMode: 'run_everything',
      workspacePath,
      openInEditor,
      renderOpenInEditor,
      normalizeMarkdownHref,
      fileLinkFromMarkdownHref,
      openMarkdownFileHref,
      onPermissionReply,
      onPlanReply,
      inspector: BROWSER_SHELL_INSPECTOR_TOOL_RENDERERS,
    }),
    [
      isStreaming,
      fileLinkFromMarkdownHref,
      openMarkdownFileHref,
      onPermissionReply,
      normalizeMarkdownHref,
      onPlanReply,
      openInEditor,
      renderOpenInEditor,
      workspacePath,
    ],
  )

  return <ToolHostProvider value={value}>{children}</ToolHostProvider>
}

function projectPathForFile(filePath: string, overrideWorkspacePath?: string, fallbackWorkspacePath?: string): string {
  const workspace = overrideWorkspacePath?.trim() || fallbackWorkspacePath?.trim() || ''
  return workspace || parentDirectoryForAbsolutePath(filePath)
}

function parentDirectoryForAbsolutePath(filePath: string): string {
  const trimmed = filePath.trim()
  if (!trimmed.startsWith('/')) return ''
  const lastSlash = trimmed.lastIndexOf('/')
  if (lastSlash <= 0) return '/'
  return trimmed.slice(0, lastSlash)
}
