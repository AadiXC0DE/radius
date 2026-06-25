import * as React from 'react'
import { getSetiIconData } from '@inspector/chat-ui/agent-items/seti-file-icon'
import { ChevronRight, Search, X } from 'lucide-react'

import type { FileEntry } from '../lib/project-git-diff-panel-types'
import {
  buildProjectGitDiffFileTree,
  filterProjectGitDiffFileTree,
  flattenProjectGitDiffFileTree,
  type ProjectGitDiffFileTreeNode,
  type ProjectGitDiffFileTreeVisibleNode,
} from '../lib/project-git-diff-file-tree'
import { splitFileNameForExtensionTruncation } from '../lib/project-git-file-name'
import { VirtualList, type VirtualListRow } from './project-git-virtual-list'

type ProjectGitDiffFileTreeProps = {
  files: FileEntry[]
  selectedFileKey: string | null
  onSelectFile: (fileKey: string) => void
}

const EMPTY_COLLAPSED_DIRECTORY_PATHS = new Set<string>()
const FILE_TREE_ROW_HEIGHT = 30

export function ProjectGitDiffFileTree({
  files,
  selectedFileKey,
  onSelectFile,
}: ProjectGitDiffFileTreeProps) {
  const [filterText, setFilterText] = React.useState('')
  const [collapsedDirectoryPaths, setCollapsedDirectoryPaths] = React.useState<ReadonlySet<string>>(
    EMPTY_COLLAPSED_DIRECTORY_PATHS,
  )
  const tree = React.useMemo(() => buildProjectGitDiffFileTree(files), [files])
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

  const toggleDirectory = React.useCallback((path: string) => {
    setCollapsedDirectoryPaths((current) => {
      const next = new Set(current)
      if (next.has(path)) {
        next.delete(path)
      } else {
        next.add(path)
      }
      return next.size === 0 ? EMPTY_COLLAPSED_DIRECTORY_PATHS : next
    })
  }, [])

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
      <div className="shrink-0 px-2.5 py-2">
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
              setFilterText(event.currentTarget.value)
              setCollapsedDirectoryPaths(EMPTY_COLLAPSED_DIRECTORY_PATHS)
            }}
          />
          {filterText ? (
            <button
              type="button"
              className="group/clear absolute right-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-blue-600 transition-colors hover:bg-blue-50 hover:text-blue-700 focus-visible:bg-blue-50 focus-visible:text-blue-700 focus-visible:outline-none dark:text-blue-300 dark:hover:bg-blue-500/15 dark:hover:text-blue-200 dark:focus-visible:bg-blue-500/15 dark:focus-visible:text-blue-200"
              aria-label="Clear file filter"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setFilterText('')
                setCollapsedDirectoryPaths(EMPTY_COLLAPSED_DIRECTORY_PATHS)
              }}
            >
              <X className="size-3.5" strokeWidth={2.5} />
              <span
                className="pointer-events-none absolute right-0 top-[calc(100%+7px)] z-20 hidden whitespace-nowrap rounded-md border bg-white px-2 py-1 text-xs leading-4 text-neutral-700 shadow-lg group-hover/clear:block group-focus-visible/clear:block dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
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
  const [containerElement, setContainerElement] = React.useState<HTMLSpanElement | null>(null)
  const [measurementElement, setMeasurementElement] = React.useState<HTMLSpanElement | null>(null)
  const [displayParts, setDisplayParts] = React.useState<FileNameDisplayParts | null>(null)
  const toneClassName = selected
    ? 'text-neutral-950 dark:text-neutral-50'
    : 'text-neutral-500 dark:text-neutral-500'

  React.useLayoutEffect(() => {
    if (!parts || !containerElement || !measurementElement || typeof window === 'undefined') {
      setDisplayParts(null)
      return
    }

    let frameId: number | null = null

    const measureText = (value: string) => {
      measurementElement.textContent = value
      return measurementElement.getBoundingClientRect().width
    }

    const measure = () => {
      const availableWidth = containerElement.clientWidth
      const fullWidth = measureText(name)
      let nextDisplayParts: FileNameDisplayParts

      if (fullWidth <= availableWidth + 0.5) {
        nextDisplayParts = {
          stem: parts.stem,
          suffix: parts.normalSuffix,
        }
      } else {
        const stemCharacters = Array.from(parts.stem)
        let low = 0
        let high = stemCharacters.length
        let bestLength = 0
        const targetWidth = Math.max(0, availableWidth - 0.5)

        while (low <= high) {
          const middle = Math.floor((low + high) / 2)
          const candidateStem = stemCharacters.slice(0, middle).join('')
          const candidateWidth = measureText(`${candidateStem}${parts.truncatedSuffix}`)

          if (candidateWidth <= targetWidth) {
            bestLength = middle
            low = middle + 1
          } else {
            high = middle - 1
          }
        }

        nextDisplayParts = {
          stem: stemCharacters.slice(0, bestLength).join(''),
          suffix: parts.truncatedSuffix,
        }
      }

      setDisplayParts((current) => (
        current?.stem === nextDisplayParts.stem && current.suffix === nextDisplayParts.suffix
          ? current
          : nextDisplayParts
      ))
    }
    const scheduleMeasure = () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId)
      frameId = window.requestAnimationFrame(() => {
        frameId = null
        measure()
      })
    }

    measure()

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', scheduleMeasure)
      return () => {
        if (frameId !== null) window.cancelAnimationFrame(frameId)
        window.removeEventListener('resize', scheduleMeasure)
      }
    }

    const resizeObserver = new ResizeObserver(scheduleMeasure)
    resizeObserver.observe(containerElement)
    resizeObserver.observe(measurementElement)

    return () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
    }
  }, [containerElement, measurementElement, name, parts])

  if (!parts) {
    return (
      <span className={['min-w-0 flex-1 truncate', toneClassName].join(' ')}>
        {name}
      </span>
    )
  }

  return (
    <span
      ref={setContainerElement}
      className={['relative flex min-w-0 flex-1 items-baseline overflow-hidden whitespace-nowrap', toneClassName].join(' ')}
    >
      <span
        ref={setMeasurementElement}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 whitespace-nowrap opacity-0"
      >
        {name}
      </span>
      <span className="shrink-0">{displayParts?.stem ?? parts.stem}</span>
      <span className="shrink-0">{displayParts?.suffix ?? parts.normalSuffix}</span>
    </span>
  )
}

type FileNameDisplayParts = {
  stem: string
  suffix: string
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
