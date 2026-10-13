import * as React from 'react'
import { getSetiIconData } from '@inspector/chat-ui/agent-items/seti-file-icon'
import { ChevronRight, Search, X } from 'lucide-react'

import type { FileEntry } from '../lib/project-git-diff-panel-types'
import {
  applyProjectGitDiffRetainedExpandedDirectoryPaths,
  buildProjectGitDiffFileTree,
  collectProjectGitDiffFileTreeDirectoryState,
  createDefaultProjectGitDiffCollapsedDirectoryPaths,
  filterProjectGitDiffFileTree,
  flattenProjectGitDiffFileTree,
  type ProjectGitDiffFileTreeNode,
  type ProjectGitDiffFileTreeVisibleNode,
} from '../lib/project-git-diff-file-tree'
import { splitFileNameForExtensionTruncation } from '../lib/project-git-file-name'
import { VirtualList, type VirtualListHandle, type VirtualListRow } from './project-git-virtual-list'

type ProjectGitDiffFileTreeProps = {
  collapseDirectoriesByDefault?: boolean
  files: FileEntry[]
  scrollSelectedFileIntoView?: boolean
  scrollSelectedFileIntoViewRequestKey?: string | null
  selectedFileKey: string | null
  onSelectFile: (fileKey: string) => void
}

const EMPTY_COLLAPSED_DIRECTORY_PATHS = new Set<string>()
const FILE_TREE_ROW_HEIGHT = 30

type CollapsedDirectoryState = {
  defaultIdentity: string
  filterText: string
  paths: ReadonlySet<string>
}

export function ProjectGitDiffFileTree({
  collapseDirectoriesByDefault = false,
  files,
  scrollSelectedFileIntoView = false,
  scrollSelectedFileIntoViewRequestKey = null,
  selectedFileKey,
  onSelectFile,
}: ProjectGitDiffFileTreeProps) {
  const listRef = React.useRef<VirtualListHandle | null>(null)
  const lastSelectedFileScrollRequestKeyRef = React.useRef<string | null>(null)
  const [filterText, setFilterText] = React.useState('')
  const tree = React.useMemo(() => buildProjectGitDiffFileTree(files), [files])
  const directoryState = React.useMemo(
    () => collectProjectGitDiffFileTreeDirectoryState(tree, selectedFileKey),
    [selectedFileKey, tree],
  )
  const defaultCollapsedDirectoryPaths = React.useMemo(
    () => normalizeCollapsedDirectoryPaths(createDefaultProjectGitDiffCollapsedDirectoryPaths(
      directoryState,
      collapseDirectoriesByDefault,
    )),
    [collapseDirectoriesByDefault, directoryState],
  )
  const defaultCollapsedDirectoryPathsIdentity = React.useMemo(
    () => collapsedDirectoryPathsIdentity(defaultCollapsedDirectoryPaths),
    [defaultCollapsedDirectoryPaths],
  )
  const directoryPathsIdentity = React.useMemo(
    () => collapsedDirectoryPathsIdentity(directoryState.directoryPaths),
    [directoryState.directoryPaths],
  )
  const selectedAncestorPathsIdentity = React.useMemo(
    () => collapsedDirectoryPathsIdentity(directoryState.selectedAncestorPaths),
    [directoryState.selectedAncestorPaths],
  )
  const retainedExpandedDirectoryPathsRef = React.useRef(new Set<string>())
  const retainedDirectoryPathsIdentityRef = React.useRef<string | null>(null)
  const retainedSelectedAncestorPathsIdentityRef = React.useRef<string | null>(null)
  const [collapsedDirectoryState, setCollapsedDirectoryState] = React.useState<CollapsedDirectoryState | null>(null)
  const collapsedDirectoryPaths = React.useMemo(() => {
    const basePaths = (
      collapsedDirectoryState?.defaultIdentity === defaultCollapsedDirectoryPathsIdentity &&
      collapsedDirectoryState.filterText === filterText
    )
      ? collapsedDirectoryState.paths
      : filterText
        ? EMPTY_COLLAPSED_DIRECTORY_PATHS
        : defaultCollapsedDirectoryPaths
    return normalizeCollapsedDirectoryPaths(applyProjectGitDiffRetainedExpandedDirectoryPaths(
      basePaths,
      retainedExpandedDirectoryPathsRef.current,
    ))
  }, [
    collapsedDirectoryState,
    defaultCollapsedDirectoryPaths,
    defaultCollapsedDirectoryPathsIdentity,
    filterText,
  ])
  React.useLayoutEffect(() => {
    const retainedExpandedDirectoryPaths = retainedExpandedDirectoryPathsRef.current
    if (retainedDirectoryPathsIdentityRef.current !== directoryPathsIdentity) {
      for (const path of retainedExpandedDirectoryPaths) {
        if (!directoryState.directoryPaths.has(path)) retainedExpandedDirectoryPaths.delete(path)
      }
      retainedDirectoryPathsIdentityRef.current = directoryPathsIdentity
    }
    if (retainedSelectedAncestorPathsIdentityRef.current !== selectedAncestorPathsIdentity) {
      for (const path of directoryState.selectedAncestorPaths) {
        retainedExpandedDirectoryPaths.add(path)
      }
      retainedSelectedAncestorPathsIdentityRef.current = selectedAncestorPathsIdentity
    }
  })
  const filteredTree = React.useMemo(
    () => filterProjectGitDiffFileTree(tree, filterText),
    [filterText, tree],
  )
  const visibleNodes = React.useMemo(
    () => flattenProjectGitDiffFileTree(filteredTree, collapsedDirectoryPaths),
    [collapsedDirectoryPaths, filteredTree],
  )
  const rows = React.useMemo<VirtualListRow[]>(
    () => visibleNodes.map((visibleNode) => ({
      key: visibleNode.node.id,
      estimatedHeight: FILE_TREE_ROW_HEIGHT,
    })),
    [visibleNodes],
  )
  const selectedVisibleNodeIndex = React.useMemo(
    () => visibleNodes.findIndex((visibleNode) => (
      visibleNode.node.kind === 'file' &&
      visibleNode.node.fileKey === selectedFileKey
    )),
    [selectedFileKey, visibleNodes],
  )

  React.useLayoutEffect(() => {
    if (!scrollSelectedFileIntoView || selectedVisibleNodeIndex < 0) return
    const requestKey = scrollSelectedFileIntoViewRequestKey ?? '__default__'
    if (lastSelectedFileScrollRequestKeyRef.current === requestKey) return
    const list = listRef.current
    if (!list) return
    list.scrollToIndex(selectedVisibleNodeIndex, { align: 'center' })
    lastSelectedFileScrollRequestKeyRef.current = requestKey
  }, [scrollSelectedFileIntoView, scrollSelectedFileIntoViewRequestKey, selectedVisibleNodeIndex])

  React.useEffect(() => {
    if (scrollSelectedFileIntoView) return
    lastSelectedFileScrollRequestKeyRef.current = null
  }, [scrollSelectedFileIntoView])

  const toggleDirectory = React.useCallback((path: string) => {
    const next = new Set(collapsedDirectoryPaths)
    if (next.has(path)) {
      next.delete(path)
      retainedExpandedDirectoryPathsRef.current.add(path)
    } else {
      next.add(path)
      retainedExpandedDirectoryPathsRef.current.delete(path)
    }
    setCollapsedDirectoryState({
      defaultIdentity: defaultCollapsedDirectoryPathsIdentity,
      filterText,
      paths: next.size === 0 ? EMPTY_COLLAPSED_DIRECTORY_PATHS : next,
    })
  }, [collapsedDirectoryPaths, defaultCollapsedDirectoryPathsIdentity, filterText])

  const renderRow = React.useCallback((row: VirtualListRow, index: number) => {
    const visibleNode = visibleNodes[index]
    if (!visibleNode || visibleNode.node.id !== row.key) return null
    return (
      <ProjectGitDiffFileTreeRow
        collapsedDirectoryPaths={collapsedDirectoryPaths}
        onSelectFile={onSelectFile}
        onToggleDirectory={toggleDirectory}
        selectedFileKey={selectedFileKey}
        visibleNode={visibleNode}
      />
    )
  }, [
    collapsedDirectoryPaths,
    onSelectFile,
    selectedFileKey,
    toggleDirectory,
    visibleNodes,
  ])

  return (
    <aside
      data-project-git-diff-file-tree=""
      className="browser-shell-diff-file-tree-panel flex h-full min-h-0 min-w-0 flex-col border-l bg-white dark:bg-neutral-950"
      style={{ borderColor: 'var(--window-c-separator, #e5e5e5)' }}
      aria-label="Changed files"
    >
      <div className="relative z-10 shrink-0 px-2.5 py-2">
        <div className="relative block min-w-0">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-neutral-400 dark:text-neutral-500"
            strokeWidth={2}
          />
          <input
            type="text"
            value={filterText}
            placeholder="Filter files..."
            aria-label="Filter changed files"
            className="h-8 w-full min-w-0 rounded-lg border bg-white pl-8 pr-8 text-sm leading-5 text-neutral-800 outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-300 focus:bg-white dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:focus:border-neutral-700"
            style={{ borderColor: 'var(--window-c-separator, #e5e5e5)' }}
            onChange={(event) => {
              const nextFilterText = event.currentTarget.value
              setFilterText(nextFilterText)
              setCollapsedDirectoryState({
                defaultIdentity: defaultCollapsedDirectoryPathsIdentity,
                filterText: nextFilterText,
                paths: nextFilterText ? EMPTY_COLLAPSED_DIRECTORY_PATHS : defaultCollapsedDirectoryPaths,
              })
            }}
          />
          {filterText ? (
            <button
              type="button"
              className="group/clear absolute right-1.5 top-1/2 z-20 grid size-5 -translate-y-1/2 place-items-center rounded text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 focus-visible:bg-neutral-100 focus-visible:text-neutral-900 focus-visible:outline-none dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100 dark:focus-visible:bg-neutral-800 dark:focus-visible:text-neutral-100"
              aria-label="Clear file filter"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setFilterText('')
                setCollapsedDirectoryState({
                  defaultIdentity: defaultCollapsedDirectoryPathsIdentity,
                  filterText: '',
                  paths: defaultCollapsedDirectoryPaths,
                })
              }}
            >
              <X className="size-3.5" strokeWidth={2.5} />
              <span
                className="pointer-events-none absolute right-0 top-[calc(100%+7px)] z-50 hidden whitespace-nowrap rounded-md border bg-white px-2 py-1 text-xs leading-4 text-neutral-700 shadow-lg group-hover/clear:block group-focus-visible/clear:block dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
                style={{ borderColor: 'var(--window-c-separator, #e5e5e5)' }}
              >
                Clear filter
              </span>
            </button>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 min-w-0 flex-1">
        {visibleNodes.length === 0 ? (
          <div className="px-4 py-3 text-[12px] leading-5 text-neutral-400 dark:text-neutral-500">
            No files match.
          </div>
        ) : (
          <VirtualList
            ref={listRef}
            rows={rows}
            renderRow={renderRow}
            overscanPx={420}
            className="browser-shell-diff-scroller h-full min-h-0 min-w-0 overflow-x-hidden overflow-y-auto px-1 pb-2 [scrollbar-width:thin]"
            style={{ scrollbarColor: 'rgba(115, 115, 115, 0.35) transparent' }}
          />
        )}
      </div>
    </aside>
  )
}

function collapsedDirectoryPathsIdentity(paths: ReadonlySet<string>): string {
  return Array.from(paths).sort().join('\n')
}

function normalizeCollapsedDirectoryPaths(paths: ReadonlySet<string>): ReadonlySet<string> {
  return paths.size === 0 ? EMPTY_COLLAPSED_DIRECTORY_PATHS : paths
}

function ProjectGitDiffFileTreeRow({
  collapsedDirectoryPaths,
  onSelectFile,
  onToggleDirectory,
  selectedFileKey,
  visibleNode,
}: {
  collapsedDirectoryPaths: ReadonlySet<string>
  onSelectFile: (fileKey: string) => void
  onToggleDirectory: (path: string) => void
  selectedFileKey: string | null
  visibleNode: ProjectGitDiffFileTreeVisibleNode
}) {
  const { depth, node } = visibleNode
  const paddingLeft = 6 + depth * 18

  if (node.kind === 'directory') {
    const expanded = !collapsedDirectoryPaths.has(node.path)
    return (
      <button
        type="button"
        className="group flex h-[30px] w-full min-w-0 items-center gap-1 rounded-md pr-2 text-left text-sm leading-5 text-neutral-700 transition-colors hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-900/80"
        style={{ paddingLeft }}
        aria-expanded={expanded}
        aria-label={`${expanded ? 'Collapse' : 'Expand'} ${node.path || node.name}`}
        title={node.path || node.name}
        onClick={() => onToggleDirectory(node.path)}
      >
        <ChevronRight
          aria-hidden="true"
          className={[
            'size-3.5 shrink-0 text-neutral-500 transition-transform duration-150 ease-out dark:text-neutral-400',
            expanded ? 'rotate-90' : 'rotate-0',
          ].join(' ')}
          strokeWidth={2}
        />
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
        <span className="shrink-0 text-xs tabular-nums text-neutral-400 opacity-0 transition-opacity group-hover:opacity-100 dark:text-neutral-500">
          {node.childFileCount}
        </span>
      </button>
    )
  }

  const selected = node.fileKey === selectedFileKey
  return (
    <button
      type="button"
      data-project-git-diff-file-tree-row=""
      data-selected={selected ? 'true' : 'false'}
      className={[
        'group flex h-[30px] w-full min-w-0 items-center gap-2 rounded-md pr-2 text-left text-sm leading-5 transition-colors',
        selected
          ? 'bg-blue-50 dark:bg-blue-500/15'
          : 'hover:bg-neutral-100 dark:hover:bg-neutral-900/80',
      ].join(' ')}
      style={{ paddingLeft: paddingLeft + 18 }}
      aria-current={selected ? 'true' : undefined}
      aria-label={node.path}
      title={node.path}
      onClick={() => onSelectFile(node.fileKey)}
    >
      <DiffFileGlyph node={node} />
      <DiffFileName name={node.name} selected={selected} />
    </button>
  )
}

function DiffFileName({
  name,
  selected,
}: {
  name: string
  selected: boolean
}) {
  const parts = React.useMemo(() => splitFileNameForExtensionTruncation(name), [name])
  const toneClassName = selected
    ? 'text-neutral-950 dark:text-neutral-50'
    : 'text-neutral-500 dark:text-neutral-500'

  if (!parts) {
    return (
      <span
        className={['browser-shell-diff-file-name', toneClassName].join(' ')}
        data-project-git-diff-file-name=""
      >
        <DiffFileNameTruncate mode="truncate">{name}</DiffFileNameTruncate>
      </span>
    )
  }

  return (
    <span
      className={['browser-shell-diff-file-name browser-shell-diff-file-name--middle', toneClassName].join(' ')}
      data-project-git-diff-file-name=""
    >
      <span data-project-git-diff-truncate-segment-priority="2">
        <DiffFileNameTruncate mode="truncate">{parts.stem}</DiffFileNameTruncate>
      </span>
      <span data-project-git-diff-truncate-segment-priority="1">
        <span className="browser-shell-diff-file-name-extension">{parts.extension}</span>
      </span>
    </span>
  )
}

function DiffFileNameTruncate({
  children,
  mode,
}: {
  children: string
  mode: 'fruncate' | 'truncate'
}) {
  const content = <DiffFileNameTruncateContent mode={mode}>{children}</DiffFileNameTruncateContent>
  const marker = <DiffFileNameTruncateMarker />

  return (
    <span
      data-project-git-diff-truncate-container={mode}
      data-project-git-diff-truncate-variant="default"
    >
      <span data-project-git-diff-truncate-grid="">
        {mode === 'truncate' ? (
          <>
            {content}
            {marker}
          </>
        ) : (
          <>
            {marker}
            {content}
            <span data-project-git-diff-truncate-fill="" aria-hidden="true" />
          </>
        )}
      </span>
    </span>
  )
}

function DiffFileNameTruncateContent({
  children,
  mode,
}: {
  children: string
  mode: 'fruncate' | 'truncate'
}) {
  const renderContent = () => (mode === 'fruncate' ? <span>{children}</span> : children)

  return (
    <span data-project-git-diff-truncate-content-wrapper="">
      <span data-project-git-diff-truncate-content="visible">{renderContent()}</span>
      <span data-project-git-diff-truncate-content="overflow" aria-hidden="true">
        {renderContent()}
      </span>
    </span>
  )
}

function DiffFileNameTruncateMarker() {
  return (
    <span data-project-git-diff-truncate-marker-cell="" aria-hidden="true">
      <span data-project-git-diff-truncate-marker="">...</span>
    </span>
  )
}

function DiffFileGlyph({
  node,
}: {
  node: Extract<ProjectGitDiffFileTreeNode, { kind: 'file' }>
}) {
  const { component: Icon, colorClass } = getSetiIconData(node.path)

  return (
    <span className="grid size-5 shrink-0 place-items-center" data-project-git-diff-file-tree-status={node.status} aria-hidden="true">
      <Icon className={colorClass} fontSize="19px" />
    </span>
  )
}
