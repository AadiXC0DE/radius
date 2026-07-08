import * as React from 'react'
import { flushSync } from 'react-dom'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { ghcolors, vscDarkPlus } from 'react-syntax-highlighter/dist/cjs/styles/prism'
import { ExternalLink, Folders, RefreshCw } from 'lucide-react'
import { getSetiIconData } from '@inspector/chat-ui/agent-items/seti-file-icon'

import { useColResizeCursor } from '@renderer/shared/hooks/use-col-resize-cursor'
import { useDragHandle } from '@renderer/shared/hooks/use-drag-handle'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import { getFilePageFaviconDataUri } from '@renderer/features/tabs/lib/chat-page-favicon'
import {
  BROWSER_SHELL_LIST_WORKSPACE_FILES_MAX_FILES,
  BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES,
  type BrowserShellListWorkspaceFilesResponse,
  type BrowserShellWorkspaceFileEntry,
  type BrowserShellReadTextFileResponse,
} from '@shared/files/contracts'
import {
  buildSolCoreFileViewerPageUrl,
  parseFileViewerPageUrl,
  type FileViewerPageUrlPayload,
} from '@shared/internal-pages/urls'
import { ProjectGitDiffFileTree } from '@renderer/features/project-git/diff/components/project-git-diff-file-tree'
import type { FileEntry } from '@renderer/features/project-git/diff/lib/project-git-diff-panel-types'

type FileViewerWindow = Window & {
  chrome?: {
    corona?: {
      fs?: {
        read?: (request: { path: string; maxBytes?: number }) => Promise<unknown>
        list?: (request: { rootPath: string; selectedPath?: string | null; maxFiles?: number }) => Promise<unknown>
      }
    }
  }
}

type FileViewerTreeFileEntry = FileEntry & {
  absolutePath: string
}

interface FileViewerPanelProps {
  payload: FileViewerPageUrlPayload
}

const FILE_VIEWER_SCROLLER_STYLE = {
  scrollbarColor: 'rgba(115, 115, 115, 0.35) transparent',
} as React.CSSProperties

const FILE_VIEWER_SCROLLER_CLASS_NAME = [
  'browser-shell-diff-scroller h-full min-h-0 min-w-0 overflow-auto',
  'border-t border-[var(--window-c-separator,#e5e5e5)]',
  '[scrollbar-width:thin]',
  '[&::-webkit-scrollbar]:h-2',
  '[&::-webkit-scrollbar]:w-2',
  '[&::-webkit-scrollbar-track]:bg-transparent',
  '[&::-webkit-scrollbar-thumb]:rounded-full',
  '[&::-webkit-scrollbar-thumb]:border-2',
  '[&::-webkit-scrollbar-thumb]:border-solid',
  '[&::-webkit-scrollbar-thumb]:border-transparent',
  '[&::-webkit-scrollbar-thumb]:bg-neutral-500/35',
  '[&::-webkit-scrollbar-thumb]:bg-clip-content',
  'dark:[&::-webkit-scrollbar-thumb]:bg-neutral-400/35',
].join(' ')

const DEFAULT_FILE_VIEWER_FILE_TREE_WIDTH_PX = 300
const MIN_FILE_VIEWER_FILE_TREE_WIDTH_PX = 220
const MAX_FILE_VIEWER_FILE_TREE_WIDTH_PX = 520
const MIN_FILE_VIEWER_CONTENT_WIDTH_PX = 280
const FILE_VIEWER_HIGHLIGHT_MAX_CHARS = 300_000
const FILE_VIEWER_HIGHLIGHT_MAX_LINES = 4_000
const FILE_VIEWER_PLAIN_MAX_LINES = 10_000
const FILE_VIEWER_SYNTAX_THEME_LIGHT = createTransparentTheme(ghcolors)
const FILE_VIEWER_SYNTAX_THEME_DARK = createTransparentTheme(vscDarkPlus)

const FILE_VIEWER_CODE_FONT_FAMILY = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace"
const FILE_VIEWER_LINE_NUMBER_COLOR_LIGHT = 'rgb(107, 114, 128)'
const FILE_VIEWER_LINE_NUMBER_COLOR_DARK = 'rgb(156, 163, 175)'
const FILE_VIEWER_LINE_NUMBER_BORDER_LIGHT = '#e5e7eb'
const FILE_VIEWER_LINE_NUMBER_BORDER_DARK = '#262626'
const FILE_VIEWER_SETI_FAVICON_FONT = '34px seti'

function getFileName(path: string): string {
  const normalized = path.trim().replace(/[\\/]+$/u, '')
  if (!normalized) return 'File'
  return normalized.split(/[\\/]/u).pop() || normalized
}

function getParentPath(path: string): string {
  const trimmed = path.trim()
  const slash = trimmed.lastIndexOf('/')
  if (slash <= 0) return '/'
  return trimmed.slice(0, slash)
}

function normalizeAbsolutePath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/\/+$/u, '')
}

function pathIsInsideRoot(filePath: string, rootPath: string): boolean {
  const normalizedFilePath = normalizeAbsolutePath(filePath)
  const normalizedRootPath = normalizeAbsolutePath(rootPath)
  return normalizedFilePath === normalizedRootPath || normalizedFilePath.startsWith(`${normalizedRootPath}/`)
}

function getWorkspaceRootPath(filePath: string, workspacePath?: string | null): string {
  const normalizedWorkspacePath = workspacePath?.trim()
  if (normalizedWorkspacePath && pathIsInsideRoot(filePath, normalizedWorkspacePath)) {
    return normalizedWorkspacePath
  }
  return getParentPath(filePath)
}

function shouldOpenFileTreeForPayload(payload: FileViewerPageUrlPayload): boolean {
  return Boolean(payload.workspacePath?.trim())
}

function fileTreeScrollRequestKeyForPayload(payload: FileViewerPageUrlPayload): string | null {
  return shouldOpenFileTreeForPayload(payload) ? normalizeAbsolutePath(payload.filePath) : null
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function getFileTreePath(filePath: string, workspacePath?: string | null): string {
  const normalizedFilePath = filePath.trim().replace(/\\/g, '/')
  const normalizedWorkspacePath = workspacePath?.trim().replace(/\\/g, '/').replace(/\/+$/u, '') ?? ''
  if (normalizedWorkspacePath && normalizedFilePath.startsWith(`${normalizedWorkspacePath}/`)) {
    return normalizedFilePath.slice(normalizedWorkspacePath.length + 1)
  }
  return normalizedFilePath.replace(/^\/+/u, '')
}

function currentWorkspaceFileEntry(filePath: string, rootPath: string): BrowserShellWorkspaceFileEntry {
  return {
    path: getFileTreePath(filePath, rootPath) || getFileName(filePath),
    absolutePath: filePath,
  }
}

function createFileTreeEntry(file: BrowserShellWorkspaceFileEntry): FileViewerTreeFileEntry {
  const key = `file:${file.absolutePath}`
  return {
    key,
    absolutePath: file.absolutePath,
    path: file.path || getFileName(file.absolutePath),
    status: 'modified',
    additions: 0,
    deletions: 0,
    hasLineStats: false,
    baseBlobOid: null,
    currentBlobOid: null,
    isBinary: false,
    revision: key,
    mode: 'unstaged',
    exactBodyKey: key,
    revisionBodyKey: key,
    bodyFamilyKey: key,
    bodyMetadata: null,
    load: { kind: 'pending' },
  }
}

function normalizeReadResponse(value: unknown, path: string): BrowserShellReadTextFileResponse {
  if (value && typeof value === 'object' && 'success' in value) {
    return value as BrowserShellReadTextFileResponse
  }
  return {
    success: false,
    path,
    error: 'File viewer response was invalid.',
  }
}

function normalizeListResponse(value: unknown, rootPath: string): BrowserShellListWorkspaceFilesResponse {
  if (value && typeof value === 'object' && 'success' in value) {
    return value as BrowserShellListWorkspaceFilesResponse
  }
  return {
    success: false,
    rootPath,
    files: [],
    error: 'File list response was invalid.',
  }
}

async function readTextFile(path: string): Promise<BrowserShellReadTextFileResponse> {
  const request = {
    path,
    maxBytes: BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES,
  }
  const coronaRead = (window as FileViewerWindow).chrome?.corona?.fs?.read
  if (typeof coronaRead === 'function') {
    return normalizeReadResponse(await coronaRead(request), path)
  }
  return window.browserShell.readTextFile(request)
}

async function listWorkspaceFiles(rootPath: string, selectedPath: string): Promise<BrowserShellListWorkspaceFilesResponse> {
  const request = {
    rootPath,
    selectedPath,
    maxFiles: BROWSER_SHELL_LIST_WORKSPACE_FILES_MAX_FILES,
  }
  const coronaList = (window as FileViewerWindow).chrome?.corona?.fs?.list
  if (typeof coronaList === 'function') {
    return normalizeListResponse(await coronaList(request), rootPath)
  }
  return window.browserShell.listWorkspaceFiles(request)
}

function lineId(lineNumber: number): string {
  return `file-viewer-line-${lineNumber}`
}

function getCurrentDocumentTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'light'
  const root = document.documentElement
  return root.classList.contains('dark') || root.dataset.theme === 'dark' ? 'dark' : 'light'
}

function useIsDarkMode() {
  const [isDarkMode, setIsDarkMode] = React.useState(() => {
    return getCurrentDocumentTheme() === 'dark'
  })

  React.useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const root = document.documentElement
    const update = () => {
      setIsDarkMode(getCurrentDocumentTheme() === 'dark')
    }
    if (typeof MutationObserver === 'undefined') return undefined
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => observer.disconnect()
  }, [])

  return isDarkMode
}

function createTransparentTheme<T extends Record<string, object>>(baseTheme: T): T {
  const transparentTheme = {} as T
  for (const key in baseTheme) {
    const style = baseTheme[key]
    transparentTheme[key] = {
      ...style,
      background: 'transparent',
      backgroundColor: 'transparent',
    } as T[typeof key]
  }
  return transparentTheme
}

function getSetiColorHex(colorClass: string, theme: 'light' | 'dark'): string {
  const lightColor = /(?:^|\s)text-\[(#[0-9a-fA-F]{6})\]/u.exec(colorClass)?.[1]
  const darkColor = /(?:^|\s)dark:text-\[(#[0-9a-fA-F]{6})\]/u.exec(colorClass)?.[1]
  return (theme === 'dark' ? darkColor : lightColor) ?? lightColor ?? darkColor ?? '#6d8086'
}

function createSetiFileFaviconPngDataUri(filePath: string): string | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 32
  canvas.height = 32
  const context = canvas.getContext('2d')
  if (!context) return null

  const icon = getSetiIconData(filePath)
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = getSetiColorHex(icon.colorClass, getCurrentDocumentTheme())
  context.font = FILE_VIEWER_SETI_FAVICON_FONT
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(icon.glyph, 16, 17)
  return canvas.toDataURL('image/png')
}

async function resolveSetiFileFaviconDataUri(filePath: string): Promise<string | null> {
  if (typeof document === 'undefined') return null
  try {
    await document.fonts?.load(FILE_VIEWER_SETI_FAVICON_FONT)
    await document.fonts?.ready
  } catch {
    return null
  }
  return createSetiFileFaviconPngDataUri(filePath)
}

function normalizeSyntaxLanguage(language: string): string {
  const trimmed = language.trim().toLowerCase()
  if (!trimmed) return 'text'
  if (['html', 'htm', 'xhtml'].includes(trimmed)) return 'markup'
  if (['react', 'jsx', 'javascriptreact'].includes(trimmed)) return 'jsx'
  if (['tsx', 'typescriptreact'].includes(trimmed)) return 'tsx'
  if (trimmed === 'svg') return 'xml'
  if (trimmed === 'shell') return 'bash'
  if (trimmed === 'py') return 'python'
  if (trimmed === 'js' || trimmed === 'cjs' || trimmed === 'mjs') return 'javascript'
  if (trimmed === 'ts' || trimmed === 'mts' || trimmed === 'cts') return 'typescript'
  if (trimmed === 'yml') return 'yaml'
  if (trimmed === 'md') return 'markdown'
  if (trimmed === 'rs') return 'rust'
  return trimmed
}

function getSyntaxLanguageFromPath(path: string): string {
  const fileName = getFileName(path).toLowerCase()
  if (fileName === 'dockerfile') return 'docker'
  if (fileName === 'makefile') return 'makefile'
  const lastDot = fileName.lastIndexOf('.')
  if (lastDot === -1 || lastDot === fileName.length - 1) return 'text'
  return normalizeSyntaxLanguage(fileName.slice(lastDot + 1))
}

function setFileViewerDocumentMetadata(filePath: string, line: number | null): void {
  const title = `${getFileName(filePath)}${line ? `:${line}` : ''}`
  document.title = title

  let favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"][data-file-viewer-favicon]')
  if (!favicon) {
    favicon = document.createElement('link')
    favicon.rel = 'icon'
    favicon.type = 'image/svg+xml'
    favicon.setAttribute('data-file-viewer-favicon', 'true')
    document.head.appendChild(favicon)
  }
  favicon.type = 'image/svg+xml'
  favicon.href = getFilePageFaviconDataUri(filePath)
  favicon.dataset.fileViewerFaviconPath = filePath
  void resolveSetiFileFaviconDataUri(filePath).then((setiFaviconHref) => {
    if (!setiFaviconHref) return
    const currentFavicon = document.querySelector<HTMLLinkElement>('link[rel="icon"][data-file-viewer-favicon]')
    if (currentFavicon?.dataset.fileViewerFaviconPath === filePath) {
      currentFavicon.type = 'image/png'
      currentFavicon.href = setiFaviconHref
    }
  })
}

function FileViewerStatusMessage({
  title,
  subtitle,
}: {
  title: string
  subtitle?: string
}) {
  return (
    <div className="absolute inset-0 flex min-h-0 flex-col items-center justify-center px-6 text-center">
      <div className="text-[13px] font-medium leading-5 text-neutral-700 dark:text-neutral-200">
        {title}
      </div>
      {subtitle ? (
        <div className="mt-1 max-w-md text-[12px] leading-5 text-neutral-400 dark:text-neutral-500">
          {subtitle}
        </div>
      ) : null}
    </div>
  )
}

const FileViewerPlainCode = React.memo(function FileViewerPlainCode({
  lines,
  targetLine,
}: {
  lines: string[]
  targetLine: number | null
}) {
  const visibleLines = lines.length > FILE_VIEWER_PLAIN_MAX_LINES
    ? lines.slice(0, FILE_VIEWER_PLAIN_MAX_LINES)
    : lines
  return (
    <pre className="m-0 min-w-max py-2 font-mono text-[12px] leading-5 text-neutral-900 dark:text-neutral-100">
      <code>
        {visibleLines.map((line, index) => {
          const lineNumber = index + 1
          const selected = targetLine === lineNumber
          return (
            <span
              key={lineId(lineNumber)}
              id={lineId(lineNumber)}
              className={[
                'grid min-h-5 grid-cols-[4.5rem_minmax(0,1fr)]',
                selected
                  ? 'bg-yellow-100 text-neutral-950 dark:bg-yellow-500/20 dark:text-neutral-50'
                  : 'hover:bg-neutral-50 dark:hover:bg-neutral-900/70',
              ].join(' ')}
            >
              <span className="select-none border-r border-neutral-200 pr-3 text-right text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
                {lineNumber}
              </span>
              <span className="px-3 whitespace-pre">{line || ' '}</span>
            </span>
          )
        })}
      </code>
      {visibleLines.length < lines.length ? (
        <span className="block select-none px-3 py-2 font-sans text-[12px] leading-5 text-neutral-400 dark:text-neutral-500">
          Showing first {visibleLines.length.toLocaleString()} of {lines.length.toLocaleString()} lines.
        </span>
      ) : null}
    </pre>
  )
})

const FileViewerHighlightedCode = React.memo(function FileViewerHighlightedCode({
  content,
  filePath,
  targetLine,
}: {
  content: string
  filePath: string
  targetLine: number | null
}) {
  const isDarkMode = useIsDarkMode()
  const syntaxLanguage = React.useMemo(() => getSyntaxLanguageFromPath(filePath), [filePath])
  const syntaxTheme = isDarkMode ? FILE_VIEWER_SYNTAX_THEME_DARK : FILE_VIEWER_SYNTAX_THEME_LIGHT
  const lineNumberColor = isDarkMode ? FILE_VIEWER_LINE_NUMBER_COLOR_DARK : FILE_VIEWER_LINE_NUMBER_COLOR_LIGHT
  const lineNumberBorderColor = isDarkMode ? FILE_VIEWER_LINE_NUMBER_BORDER_DARK : FILE_VIEWER_LINE_NUMBER_BORDER_LIGHT

  return (
    <SyntaxHighlighter
      language={syntaxLanguage}
      style={syntaxTheme}
      customStyle={{
        margin: 0,
        minWidth: 'max-content',
        overflow: 'visible',
        padding: '8px 0',
        background: 'transparent',
        border: 'none',
        boxShadow: 'none',
        fontFamily: FILE_VIEWER_CODE_FONT_FAMILY,
        fontSize: '12px',
        lineHeight: '20px',
      }}
      codeTagProps={{
        style: {
          fontFamily: FILE_VIEWER_CODE_FONT_FAMILY,
          fontSize: '12px',
          lineHeight: '20px',
          background: 'transparent',
          border: 'none',
          boxShadow: 'none',
        },
      }}
      showLineNumbers
      showInlineLineNumbers
      wrapLines
      lineNumberStyle={() => ({
        display: 'inline-block',
        boxSizing: 'border-box',
        width: '4.5rem',
        minWidth: '4.5rem',
        marginRight: '0.75rem',
        paddingRight: '0.75rem',
        textAlign: 'right',
        userSelect: 'none',
        borderRight: `1px solid ${lineNumberBorderColor}`,
        color: lineNumberColor,
      })}
      lineProps={(lineNumber) => ({
        id: lineId(lineNumber),
        className: [
          'block min-h-5 pr-3',
          lineNumber === targetLine
            ? 'bg-yellow-100 text-neutral-950 dark:bg-yellow-500/20 dark:text-neutral-50'
            : 'hover:bg-neutral-50 dark:hover:bg-neutral-900/70',
        ].join(' '),
      })}
      PreTag="pre"
    >
      {content}
    </SyntaxHighlighter>
  )
})

export function FileViewerPanel({ payload }: FileViewerPanelProps) {
  const [activePayload, setActivePayload] = React.useState(payload)
  const filePath = activePayload.filePath
  const targetLine = activePayload.line ?? null
  const title = getFileName(filePath)
  const workspaceRootPath = React.useMemo(
    () => getWorkspaceRootPath(filePath, activePayload.workspacePath),
    [activePayload.workspacePath, filePath],
  )
  const [response, setResponse] = React.useState<BrowserShellReadTextFileResponse | null>(null)
  const [fileListResponse, setFileListResponse] = React.useState<BrowserShellListWorkspaceFilesResponse | null>(null)
  const [fileListLoading, setFileListLoading] = React.useState(true)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const requestIdRef = React.useRef(0)
  const loadedFilePathRef = React.useRef<string | null>(null)
  const scrolledPayloadKeyRef = React.useRef<string | null>(null)
  const fileListRequestIdRef = React.useRef(0)
  const contentGridRef = React.useRef<HTMLDivElement | null>(null)
  const scrollerRef = React.useRef<HTMLDivElement | null>(null)
  const [contentGridWidthPx, setContentGridWidthPx] = React.useState(0)
  const [fileTreeOpen, setFileTreeOpen] = React.useState(() => shouldOpenFileTreeForPayload(payload))
  const [selectedFileTreeScrollRequestKey, setSelectedFileTreeScrollRequestKey] = React.useState(() => fileTreeScrollRequestKeyForPayload(payload))
  const [fileTreeWidthPx, setFileTreeWidthPx] = React.useState(DEFAULT_FILE_VIEWER_FILE_TREE_WIDTH_PX)
  const [isFileTreeResizeHandleHovered, setIsFileTreeResizeHandleHovered] = React.useState(false)

  React.useEffect(() => {
    const handlePopState = () => {
      const nextPayload = parseFileViewerPageUrl(window.location.href)
      if (nextPayload) {
        setActivePayload(nextPayload)
        const shouldOpenFileTree = shouldOpenFileTreeForPayload(nextPayload)
        setSelectedFileTreeScrollRequestKey(fileTreeScrollRequestKeyForPayload(nextPayload))
        if (shouldOpenFileTree) setFileTreeOpen(true)
      }
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  React.useEffect(() => {
    setFileViewerDocumentMetadata(filePath, targetLine)
  }, [filePath, targetLine])

  const loadFile = React.useCallback(async () => {
    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId
    setLoading(true)
    setError(null)

    try {
      const nextResponse = await readTextFile(filePath)
      if (requestIdRef.current !== requestId) return
      loadedFilePathRef.current = filePath
      setResponse(nextResponse)
      setError(nextResponse.success ? null : nextResponse.error)
    } catch (loadError) {
      if (requestIdRef.current !== requestId) return
      loadedFilePathRef.current = filePath
      setResponse(null)
      setError(loadError instanceof Error ? loadError.message : String(loadError))
    } finally {
      if (requestIdRef.current === requestId) setLoading(false)
    }
  }, [filePath])

  // Read the selected path through a ref so the workspace listing only
  // refetches when the root changes, not on every file selection. Files
  // missing from a stale listing are prepended client-side by
  // `fileTreeFiles` below.
  const selectedFilePathRef = useLatestRef(filePath)
  const loadWorkspaceFiles = React.useCallback(async () => {
    const requestId = fileListRequestIdRef.current + 1
    fileListRequestIdRef.current = requestId
    setFileListLoading(true)

    try {
      const nextResponse = await listWorkspaceFiles(workspaceRootPath, selectedFilePathRef.current)
      if (fileListRequestIdRef.current !== requestId) return
      setFileListResponse(nextResponse)
    } catch (loadError) {
      if (fileListRequestIdRef.current !== requestId) return
      setFileListResponse({
        success: false,
        rootPath: workspaceRootPath,
        files: [],
        error: loadError instanceof Error ? loadError.message : String(loadError),
      })
    } finally {
      if (fileListRequestIdRef.current === requestId) setFileListLoading(false)
    }
  }, [selectedFilePathRef, workspaceRootPath])

  const fileTreeFiles = React.useMemo(
    () => {
      const fallbackFile = currentWorkspaceFileEntry(filePath, workspaceRootPath)
      const files = fileListResponse?.success && fileListResponse.files.length > 0
        ? fileListResponse.files
        : [fallbackFile]
      const selectedFilePath = normalizeAbsolutePath(filePath)
      const hasSelectedFile = files.some((file) => normalizeAbsolutePath(file.absolutePath) === selectedFilePath)
      return (hasSelectedFile ? files : [fallbackFile, ...files]).map(createFileTreeEntry)
    },
    [fileListResponse, filePath, workspaceRootPath],
  )
  const selectedFileKey = React.useMemo(() => {
    const selectedFilePath = normalizeAbsolutePath(filePath)
    return fileTreeFiles.find((file) => normalizeAbsolutePath(file.absolutePath) === selectedFilePath)?.key
      ?? fileTreeFiles[0]?.key
      ?? null
  }, [filePath, fileTreeFiles])
  const hasFileTree = Boolean(selectedFileKey)
  const activeFileTreeMinWidth = React.useMemo(() => {
    if (contentGridWidthPx <= 0) return MIN_FILE_VIEWER_FILE_TREE_WIDTH_PX
    const availableWidth = Math.max(0, contentGridWidthPx - MIN_FILE_VIEWER_CONTENT_WIDTH_PX)
    return Math.min(MIN_FILE_VIEWER_FILE_TREE_WIDTH_PX, availableWidth)
  }, [contentGridWidthPx])
  const activeFileTreeMaxWidth = React.useMemo(() => {
    const configuredMaxWidth = Math.max(activeFileTreeMinWidth, MAX_FILE_VIEWER_FILE_TREE_WIDTH_PX)
    if (contentGridWidthPx <= 0) return configuredMaxWidth
    const availableWidth = Math.max(0, contentGridWidthPx - MIN_FILE_VIEWER_CONTENT_WIDTH_PX)
    return Math.max(activeFileTreeMinWidth, Math.min(configuredMaxWidth, availableWidth))
  }, [activeFileTreeMinWidth, contentGridWidthPx])
  const canOpenFileTree = hasFileTree && (contentGridWidthPx <= 0 || activeFileTreeMaxWidth > 0)
  const clampFileTreeWidth = React.useCallback(
    (width: number) => Math.round(clampNumber(width, activeFileTreeMinWidth, activeFileTreeMaxWidth)),
    [activeFileTreeMaxWidth, activeFileTreeMinWidth],
  )
  const activeFileTreeWidthPx = fileTreeOpen && canOpenFileTree ? clampFileTreeWidth(fileTreeWidthPx) : 0

  React.useEffect(() => {
    const grid = contentGridRef.current
    if (!grid || typeof ResizeObserver === 'undefined') return undefined
    const updateWidth = () => setContentGridWidthPx(grid.clientWidth)
    updateWidth()
    const resizeObserver = new ResizeObserver(updateWidth)
    resizeObserver.observe(grid)
    return () => resizeObserver.disconnect()
  }, [])

  const { isDragging: isResizingFileTree, onPointerDown: onFileTreeResizePointerDown } = useDragHandle({
    axis: 'x',
    direction: 'inverted',
    getCurrentValue: () => activeFileTreeWidthPx,
    onChange: (nextWidth) => {
      flushSync(() => {
        setFileTreeWidthPx(nextWidth)
      })
    },
    clamp: clampFileTreeWidth,
    disabled: !fileTreeOpen || !canOpenFileTree,
  })
  const fileViewerContentGridStyle = React.useMemo<React.CSSProperties>(() => ({
    ['--project-git-diff-file-tree-width' as string]: `${activeFileTreeWidthPx}px`,
    transition: isResizingFileTree
      ? 'none'
      : 'grid-template-columns 160ms cubic-bezier(0.22, 1, 0.36, 1)',
  }), [activeFileTreeWidthPx, isResizingFileTree])

  useColResizeCursor(isResizingFileTree || (fileTreeOpen && isFileTreeResizeHandleHovered))

  React.useEffect(() => {
    if (!isResizingFileTree) return undefined
    const previousUserSelect = document.body.style.userSelect
    const previousWebkitUserSelect = document.body.style.webkitUserSelect
    document.body.style.userSelect = 'none'
    document.body.style.webkitUserSelect = 'none'
    return () => {
      document.body.style.userSelect = previousUserSelect
      document.body.style.webkitUserSelect = previousWebkitUserSelect
    }
  }, [isResizingFileTree])

  React.useEffect(() => {
    void loadFile()
    return () => {
      requestIdRef.current += 1
    }
  }, [loadFile])

  React.useEffect(() => {
    void loadWorkspaceFiles()
    return () => {
      fileListRequestIdRef.current += 1
    }
  }, [loadWorkspaceFiles])

  const lines = React.useMemo(() => {
    if (!response?.success) return []
    const contentLines = response.content.split('\n')
    if (contentLines.length > 1 && contentLines[contentLines.length - 1] === '') {
      contentLines.pop()
    }
    return contentLines.length > 0 ? contentLines : ['']
  }, [response])
  const highlightedContent = React.useMemo(() => lines.join('\n'), [lines])
  const canSyntaxHighlight = response?.success
    ? highlightedContent.length > 0 &&
      response.content.length <= FILE_VIEWER_HIGHLIGHT_MAX_CHARS &&
      lines.length <= FILE_VIEWER_HIGHLIGHT_MAX_LINES
    : false

  const scrollToTargetLine = React.useCallback(() => {
    if (!targetLine) {
      scrollerRef.current?.scrollTo({ top: 0 })
      return
    }
    const element = document.getElementById(lineId(targetLine))
    element?.scrollIntoView({ block: 'center' })
  }, [targetLine])

  // Auto-scroll only when the loaded content belongs to the current payload
  // and we have not scrolled for this file/line yet. Refreshing the same
  // payload keeps the user's scroll position; scrolling stale content while
  // a newly selected file is still loading is skipped.
  React.useLayoutEffect(() => {
    if (loadedFilePathRef.current !== filePath) return
    if (!response?.success) {
      scrolledPayloadKeyRef.current = null
      return
    }
    const payloadKey = `${filePath}\n${targetLine ?? ''}`
    if (scrolledPayloadKeyRef.current === payloadKey) return
    scrolledPayloadKeyRef.current = payloadKey
    scrollToTargetLine()
  }, [filePath, response, scrollToTargetLine, targetLine])

  const toggleFileTree = React.useCallback(() => {
    if (!canOpenFileTree) return
    setFileTreeOpen((current) => !current)
  }, [canOpenFileTree])

  const selectFileFromTree = React.useCallback((fileKey: string) => {
    const selectedFile = fileTreeFiles.find((file) => file.key === fileKey)
    if (!selectedFile) return
    setSelectedFileTreeScrollRequestKey(null)
    if (normalizeAbsolutePath(selectedFile.absolutePath) === normalizeAbsolutePath(filePath)) {
      scrollToTargetLine()
      return
    }
    const nextPayload = {
      filePath: selectedFile.absolutePath,
      workspacePath: workspaceRootPath,
    }
    window.history.pushState(null, '', buildSolCoreFileViewerPageUrl(nextPayload))
    setActivePayload(nextPayload)
  }, [filePath, fileTreeFiles, scrollToTargetLine, workspaceRootPath])

  const openInEditor = React.useCallback(() => {
    const projectPath = activePayload.workspacePath?.trim() || getParentPath(filePath)
    void window.browserShell.projectGit.openFile({
      projectPath,
      filePath,
    })
  }, [activePayload.workspacePath, filePath])

  const titleFileIcon = React.useMemo(() => getSetiIconData(filePath), [filePath])
  const TitleFileIcon = titleFileIcon.component
  const subtitle = response?.success
    ? `${formatBytes(response.sizeBytes)}${response.truncated ? `, showing first ${formatBytes(response.readBytes)}` : ''}`
    : filePath
  const fileListDetail = fileListResponse?.success
    ? `${fileListResponse.files.length}${fileListResponse.truncated ? '+' : ''} files`
    : fileListLoading ? 'Loading files' : 'Files unavailable'
  const toolbarDetail = [
    targetLine ? `Line ${targetLine}` : null,
    subtitle,
    fileListDetail,
  ].filter(Boolean).join(' - ')

  return (
    <section className="browser-shell-diff-panel relative flex h-full w-full min-w-0 flex-col overflow-hidden bg-white dark:bg-neutral-950" aria-label="File viewer">
      <header className="relative z-50 flex shrink-0 flex-col overflow-visible border-b" style={{ borderColor: 'var(--window-c-separator, #e5e5e5)' }}>
        <div className="grid h-[37px] shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1 pl-2 pr-1">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center text-[13px] font-normal text-neutral-800 dark:text-neutral-100">
            <div
              className="flex h-7 min-w-0 max-w-64 items-center gap-1 rounded-md px-1.5 text-[13px] font-normal text-neutral-800 dark:text-neutral-100"
              title={filePath}
            >
              <span className="grid size-5 shrink-0 place-items-center overflow-hidden rounded-[3px]" aria-hidden="true">
                <TitleFileIcon className={titleFileIcon.colorClass} fontSize="19px" />
              </span>
              <span className="min-w-0 truncate">
                {title}
                {targetLine ? <span className="font-normal text-neutral-400 dark:text-neutral-500">:{targetLine}</span> : null}
              </span>
            </div>
            <div
              data-file-viewer-toolbar-detail=""
              className="ml-2 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[12px] text-neutral-400 dark:text-neutral-500"
              title={filePath}
            >
              {toolbarDetail}
            </div>
          </div>
          <div data-file-viewer-toolbar-actions="" className="flex shrink-0 items-center">
            <button
              type="button"
              data-project-git-diff-file-tree-toggle=""
              className={[
                'grid size-7 shrink-0 place-items-center rounded-lg transition-colors',
                fileTreeOpen
                  ? 'bg-neutral-100 text-neutral-950 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-50 dark:hover:bg-neutral-700'
                  : 'text-neutral-700 hover:bg-neutral-100 hover:text-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-neutral-50',
                canOpenFileTree ? '' : 'cursor-default opacity-40',
              ].filter(Boolean).join(' ')}
              onClick={toggleFileTree}
              disabled={!canOpenFileTree}
              aria-label={fileTreeOpen ? 'Hide files' : 'Show files'}
              aria-pressed={fileTreeOpen}
              title={fileTreeOpen ? 'Hide files' : 'Show files'}
            >
              <Folders className="size-4" strokeWidth={2} />
            </button>
            <button
              type="button"
              className="grid size-7 shrink-0 place-items-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-50 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              onClick={() => {
                void loadFile()
                void loadWorkspaceFiles()
              }}
              disabled={loading || fileListLoading}
              aria-label="Refresh file"
              title="Refresh file"
            >
              <RefreshCw className={loading || fileListLoading ? 'size-3.5 animate-spin' : 'size-3.5'} />
            </button>
            <button
              type="button"
              className="grid size-7 shrink-0 place-items-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              onClick={openInEditor}
              aria-label="Open in editor"
              title="Open in editor"
            >
              <ExternalLink className="size-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-white dark:bg-neutral-950">
        <div
          ref={contentGridRef}
          className={[
            'browser-shell-diff-content-grid relative h-full min-h-0 min-w-0',
            fileTreeOpen && canOpenFileTree
              ? 'browser-shell-diff-content-grid--with-tree'
              : 'browser-shell-diff-content-grid--single',
          ].join(' ')}
          style={fileViewerContentGridStyle}
        >
          <div className="relative h-full min-h-0 min-w-0 overflow-hidden bg-white dark:bg-neutral-950">
            {loading && !response ? (
              <FileViewerStatusMessage title="Loading file" subtitle={filePath} />
            ) : error ? (
              <FileViewerStatusMessage title="Unable to open file" subtitle={error} />
            ) : response?.success ? (
              <div ref={scrollerRef} className={FILE_VIEWER_SCROLLER_CLASS_NAME} style={FILE_VIEWER_SCROLLER_STYLE}>
                {canSyntaxHighlight ? (
                  <FileViewerHighlightedCode
                    content={highlightedContent}
                    filePath={filePath}
                    targetLine={targetLine}
                  />
                ) : (
                  <FileViewerPlainCode lines={lines} targetLine={targetLine} />
                )}
              </div>
            ) : (
              <FileViewerStatusMessage title="No file selected" />
            )}
          </div>
          {fileTreeOpen && canOpenFileTree ? (
            <ProjectGitDiffFileTree
              collapseDirectoriesByDefault
              files={fileTreeFiles}
              scrollSelectedFileIntoView={selectedFileTreeScrollRequestKey !== null}
              scrollSelectedFileIntoViewRequestKey={selectedFileTreeScrollRequestKey}
              selectedFileKey={selectedFileKey}
              onSelectFile={selectFileFromTree}
            />
          ) : null}
          {fileTreeOpen && canOpenFileTree ? (
            <div
              data-project-git-diff-file-tree-resize-handle=""
              role="separator"
              aria-label="Resize files"
              aria-orientation="vertical"
              aria-valuemin={activeFileTreeMinWidth}
              aria-valuemax={activeFileTreeMaxWidth}
              aria-valuenow={activeFileTreeWidthPx}
              className="group absolute top-0 z-30 w-4 cursor-col-resize"
              data-dragging={isResizingFileTree ? 'true' : 'false'}
              style={{
                right: `calc(${activeFileTreeWidthPx}px - 8px)`,
                bottom: 0,
              }}
              onPointerDown={(event) => {
                event.preventDefault()
                onFileTreeResizePointerDown(event)
              }}
              onPointerEnter={() => setIsFileTreeResizeHandleHovered(true)}
              onPointerLeave={() => setIsFileTreeResizeHandleHovered(false)}
            />
          ) : null}
          {fileTreeOpen && canOpenFileTree ? (
            <div
              data-project-git-diff-file-tree-resize-affordance=""
              className={`pointer-events-none absolute z-30 w-1 rounded-full bg-neutral-500/40 transition-opacity ${
                isResizingFileTree || isFileTreeResizeHandleHovered ? 'opacity-100' : 'opacity-0'
              }`}
              style={{
                top: 16,
                right: `calc(${activeFileTreeWidthPx}px - 2px)`,
                bottom: 16,
              }}
            />
          ) : null}
        </div>
      </main>
    </section>
  )
}
