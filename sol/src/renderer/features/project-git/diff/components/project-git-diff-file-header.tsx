import * as React from 'react'
import {
  ChevronDown,
  ExternalLink as LucideExternalLink,
} from 'lucide-react'

export function ProjectGitDiffFileHeader({
  additions,
  collapsed,
  deletions,
  filePath,
  hasLineStats,
  onOpenFile,
  onOpenFileViewer,
  onToggleCollapsed,
  status,
}: {
  additions: number
  collapsed: boolean
  deletions: number
  filePath: string
  hasLineStats: boolean
  onOpenFile: () => void | Promise<void>
  onOpenFileViewer: () => void | Promise<void>
  onToggleCollapsed: () => void
  status: 'added' | 'modified' | 'deleted'
}) {
  return (
    <div
      data-project-git-diff-custom-header=""
      className="flex min-h-9 w-full min-w-0 items-center bg-white px-2 py-1 text-sm leading-5 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100"
    >
      <div className="group flex h-8 w-full min-w-0 items-center gap-2 rounded-lg px-2 transition-colors hover:bg-neutral-100 dark:hover:bg-neutral-900/80">
        <CollapseDiffButton
          collapsed={collapsed}
          filePath={filePath}
          onToggleCollapsed={onToggleCollapsed}
        />
        <div className="flex h-full min-w-0 flex-1 items-center gap-2 text-left">
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              className="min-w-0 shrink truncate rounded-sm text-left text-sm leading-5 text-neutral-900 [direction:rtl] hover:underline focus-visible:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400 dark:text-neutral-100"
              aria-label={`Open ${filePath} in file viewer`}
              title={`Open ${filePath} in file viewer`}
              onClick={(event) => {
                event.stopPropagation()
                void onOpenFileViewer()
              }}
              onKeyDown={(event) => event.stopPropagation()}
            >
              {filePath}
            </button>
            {status === 'deleted' ? (
              <span className="size-1 shrink-0 rounded-full bg-red-500 dark:bg-red-400" aria-hidden="true" />
            ) : null}
          </span>
          {hasLineStats ? (
            <span className="ml-auto flex min-w-[4.5rem] shrink-0 items-center justify-end gap-1 text-right text-sm font-normal leading-5 tabular-nums">
              <span className="text-green-600 dark:text-green-400">+{additions}</span>
              <span className="text-red-500 dark:text-red-400">-{deletions}</span>
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <OpenInEditorButton
            filePath={filePath}
            onOpenFile={onOpenFile}
          />
        </div>
      </div>
    </div>
  )
}

function CollapseDiffButton({
  collapsed,
  filePath,
  onToggleCollapsed,
}: {
  collapsed: boolean
  filePath: string
  onToggleCollapsed: () => void
}) {
  const label = collapsed ? `Expand ${filePath} diff` : `Collapse ${filePath} diff`
  return (
    <button
      type="button"
      className="-ml-1 grid size-7 shrink-0 place-items-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-200 hover:text-neutral-700 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
      aria-expanded={!collapsed}
      aria-label={label}
      title={collapsed ? 'Expand diff' : 'Collapse diff'}
      onClick={(event) => {
        event.stopPropagation()
        onToggleCollapsed()
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <ChevronDown
        className={[
          'size-3.5 shrink-0 transition-transform duration-150 ease-out',
          collapsed ? '-rotate-90' : 'rotate-0',
        ].join(' ')}
        strokeWidth={2}
      />
    </button>
  )
}

function OpenInEditorButton({
  filePath,
  onOpenFile,
}: {
  filePath: string
  onOpenFile: () => void | Promise<void>
}) {
  return (
    <button
      type="button"
      data-inspector-diff-header-action=""
      className="pointer-events-none grid size-7 shrink-0 place-items-center rounded-lg text-neutral-500 opacity-0 transition-colors hover:bg-neutral-200 hover:text-neutral-600 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-300"
      aria-label={`Open ${filePath} in editor`}
      title="Open in editor"
      onClick={(event) => {
        event.stopPropagation()
        void onOpenFile()
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <LucideExternalLink className="size-3 shrink-0" />
    </button>
  )
}
