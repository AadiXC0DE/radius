import * as React from 'react'
import { FileDiff, VirtualizerContext } from '@pierre/diffs/react'
import type { FileDiffMetadata } from '@pierre/diffs'

import type { ProjectGitOpenFileExternalApp } from '@shared/project-git/contracts'
import { buildRadiusCoreFileViewerPageUrl } from '@shared/internal-pages/urls'
import { ProjectGitDiffFileHeader } from './project-git-diff-file-header'
import { DiffFilePlaceholderBody } from './project-git-diff-placeholder'
import { DIFF_OPTIONS, DIFF_STYLE, type DiffThemeType } from '../lib/project-git-diff-rendering'
import type { FileEntry } from '../lib/project-git-diff-panel-types'

type DiffFileSectionProps = {
  collapsed: boolean
  fileKey: string
  filePath: string
  entry: FileEntry
  projectPath: string
  preferredEditor: ProjectGitOpenFileExternalApp
  themeType: DiffThemeType
  onRequestLoad: (fileKey: string) => void
  onToggleCollapsed: (fileKey: string) => void
}

const DIFF_FILE_STYLE = {
  ...DIFF_STYLE,
  display: 'block',
  minWidth: 0,
} satisfies React.CSSProperties

export const DiffFileSection = React.memo(function DiffFileSection({
  collapsed,
  fileKey,
  filePath,
  entry,
  projectPath,
  preferredEditor,
  themeType,
  onRequestLoad,
  onToggleCollapsed,
}: DiffFileSectionProps) {
  const openFile = React.useCallback(async () => {
    await window.browserShell.projectGit.openFile({
      projectPath,
      filePath: entry.path,
      app: preferredEditor,
    })
  }, [entry.path, preferredEditor, projectPath])
  const openFileViewer = React.useCallback(() => {
    const absoluteFilePath = resolveProjectFilePath(projectPath, entry.path)
    window.contentViewPage?.postMessage('newtab:open-url-in-tab', {
      url: buildRadiusCoreFileViewerPageUrl({
        filePath: absoluteFilePath,
        workspacePath: projectPath,
      }),
    })
  }, [entry.path, projectPath])
  const toggleCollapsed = React.useCallback(() => {
    onToggleCollapsed(fileKey)
  }, [fileKey, onToggleCollapsed])

  const bodyMetadata = entry.bodyMetadata
  const hasRenderedBody = bodyMetadata !== null
  const renderedBodyIdentity = bodyMetadata ? getRenderedBodyIdentity(entry, bodyMetadata) : null
  const isLoadPending = entry.load.kind === 'pending' || entry.load.kind === 'refreshing'
  const renderedMetadata = React.useMemo<FileDiffMetadata | null>(
    () => collapsed ? null : bodyMetadata ?? placeholderMetadata(entry),
    [bodyMetadata, collapsed, entry],
  )
  const shouldShowPlaceholderBody = !collapsed && !hasRenderedBody
  const diffOptions = React.useMemo(
    () => ({
      ...DIFF_OPTIONS,
      themeType,
    }),
    [themeType],
  )

  // The panel's own virtual list owns scrolling and row positioning; Pierre's
  // internal virtualization stays disabled for every row.
  const fileDiff = renderedMetadata ? (
    <VirtualizerContext.Provider value={undefined}>
      <FileDiff
        key={`${hasRenderedBody ? 'plain' : 'virtual'}:${renderedBodyIdentity ?? 'placeholder'}`}
        className="block w-full min-w-0"
        fileDiff={renderedMetadata}
        options={diffOptions}
        style={DIFF_FILE_STYLE}
      />
    </VirtualizerContext.Provider>
  ) : null

  return (
    <div
      className="relative w-full min-w-0"
      data-project-git-diff-file-key={fileKey}
      data-project-git-diff-file-path={normalizeDiffFilePath(filePath)}
      data-project-git-diff-load-kind={entry.load.kind}
      data-project-git-diff-collapsed={collapsed ? 'true' : undefined}
      data-project-git-diff-load-pending={isLoadPending ? 'true' : undefined}
      data-project-git-diff-placeholder={shouldShowPlaceholderBody ? 'true' : undefined}
    >
      {/* The header lives outside Pierre so it paints with the placeholder
          on first render instead of waiting for Pierre's async lifecycle
          (worker pool / highlighter init). Pierre's own header is hidden via
          DIFF_HEADER_CSS. */}
      <div className="sticky top-0 z-[3]">
        <ProjectGitDiffFileHeader
          additions={entry.additions}
          collapsed={collapsed}
          deletions={entry.deletions}
          filePath={entry.path}
          hasLineStats={entry.hasLineStats}
          onOpenFile={openFile}
          onOpenFileViewer={openFileViewer}
          onToggleCollapsed={toggleCollapsed}
          status={entry.status}
        />
      </div>
      {fileDiff}
      {shouldShowPlaceholderBody ? (
        <DiffFilePlaceholderBody
          entry={entry}
          onRetry={() => onRequestLoad(fileKey)}
          themeType={themeType}
        />
      ) : null}
    </div>
  )
})

function normalizeDiffFilePath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/^\/+/, '')
}

function resolveProjectFilePath(projectPath: string, filePath: string): string {
  const normalizedFilePath = filePath.trim().replace(/\\/g, '/')
  if (
    normalizedFilePath.startsWith('/') ||
    /^[A-Za-z]:\//u.test(normalizedFilePath)
  ) {
    return normalizedFilePath
  }
  const normalizedProjectPath = projectPath.trim().replace(/\\/g, '/').replace(/\/+$/u, '')
  return normalizedProjectPath ? `${normalizedProjectPath}/${normalizedFilePath.replace(/^\/+/u, '')}` : normalizedFilePath
}

function getRenderedBodyIdentity(entry: FileEntry, metadata: FileDiffMetadata): string {
  return `${entry.exactBodyKey}:${metadata.cacheKey ?? entry.revisionBodyKey}`
}

function placeholderMetadata(entry: FileEntry): FileDiffMetadata {
  return {
    name: entry.path,
    type: toPierreChangeType(entry.status),
    hunks: [],
    splitLineCount: 0,
    unifiedLineCount: 0,
    isPartial: true,
    deletionLines: [],
    additionLines: [],
    cacheKey: `project-git-placeholder:${entry.key}`,
  }
}

function toPierreChangeType(status: FileEntry['status']): FileDiffMetadata['type'] {
  if (status === 'added') return 'new'
  if (status === 'deleted') return 'deleted'
  return 'change'
}
