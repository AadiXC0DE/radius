import * as React from 'react'
import { ArrowRight, Check, ChevronDown } from 'lucide-react'

import type {
  ProjectGitBranch,
  ProjectGitDiffMode,
} from '@shared/project-git/contracts'
import { ProjectGitBranchMenu } from '../../components/project-git-branch-menu'

const DIFF_BRANCH_MENU_WIDTH = 296
const DIFF_BRANCH_MENU_MIN_WIDTH = 208
const DIFF_BRANCH_MENU_PANEL_GUTTER = 8

const DIFF_SCOPE_OPTIONS = [
  { value: 'last-turn', label: 'Last turn', enabled: false },
  { value: 'staged', label: 'Staged', enabled: true },
  { value: 'unstaged', label: 'Unstaged', enabled: true },
  { value: 'branch', label: 'Branch', enabled: true },
] as const satisfies ReadonlyArray<{
  value: ProjectGitDiffMode | 'last-turn'
  label: string
  enabled: boolean
}>

export function BranchCompareSelector({
  branches,
  currentBranch,
  baseBranch,
  className,
  loading,
  error,
  onRetry,
  onSelectBaseBranch,
}: {
  branches: ProjectGitBranch[]
  currentBranch: string | null
  baseBranch: string | null
  className?: string
  loading: boolean
  error: string | null
  onRetry: () => void
  onSelectBaseBranch: (branchName: string) => void
}) {
  const [open, setOpen] = React.useState(false)
  const [menuStyle, setMenuStyle] = React.useState<React.CSSProperties | undefined>(undefined)
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const popoverRef = React.useRef<HTMLDivElement | null>(null)
  const currentLabel = currentBranch ?? 'Detached HEAD'
  const baseLabel = baseBranch ?? 'HEAD'
  const closeMenu = React.useCallback(() => setOpen(false), [])

  const compareBranches = React.useMemo(() => {
    const byName = new Map<string, ProjectGitBranch>()

    for (const branch of branches) {
      if (!branch.name || branch.name === currentBranch) continue
      byName.set(branch.name, branch)
    }

    if (baseBranch && baseBranch !== currentBranch && !byName.has(baseBranch)) {
      byName.set(baseBranch, {
        name: baseBranch,
        isCurrent: false,
        uncommittedFileCount: 0,
      })
    }

    return [...byName.values()]
  }, [baseBranch, branches, currentBranch])

  const updateMenuPlacement = React.useCallback(() => {
    const popoverElement = popoverRef.current
    const rootElement = rootRef.current
    const panelElement = rootRef.current?.closest('.browser-shell-diff-panel')
    if (!(popoverElement instanceof HTMLElement) || !(rootElement instanceof HTMLElement) || !(panelElement instanceof HTMLElement)) return

    const popoverRect = popoverElement.getBoundingClientRect()
    const rootRect = rootElement.getBoundingClientRect()
    const panelRect = panelElement.getBoundingClientRect()
    const panelLeft = panelRect.left + DIFF_BRANCH_MENU_PANEL_GUTTER
    const panelRight = panelRect.right - DIFF_BRANCH_MENU_PANEL_GUTTER
    const availableWidth = Math.max(0, panelRight - panelLeft)
    const width = Math.max(
      Math.min(DIFF_BRANCH_MENU_MIN_WIDTH, availableWidth),
      Math.min(DIFF_BRANCH_MENU_WIDTH, availableWidth),
    )
    const leftAlignedLeft = popoverRect.left
    const centeredLeft = popoverRect.left + (popoverRect.width / 2) - (width / 2)
    const desiredLeft = leftAlignedLeft + width <= panelRight ? leftAlignedLeft : centeredLeft
    const clampedViewportLeft = clampNumber(desiredLeft, panelLeft, panelRight - width)

    setMenuStyle({
      left: `${Math.round(clampedViewportLeft - rootRect.left)}px`,
      width: `${Math.round(width)}px`,
    })
  }, [])

  React.useLayoutEffect(() => {
    if (!open) return
    updateMenuPlacement()
  }, [open, updateMenuPlacement])

  useDismissablePopover({
    open,
    rootRef,
    onClose: closeMenu,
    onResize: updateMenuPlacement,
  })

  return (
    <div
      ref={rootRef}
      className={[
        'relative flex min-w-0 shrink items-center gap-2 text-[13px] font-normal text-neutral-800 dark:text-neutral-100',
        className ?? '',
      ].join(' ')}
      aria-label="Branch comparison"
    >
      <span className="max-w-32 truncate" title={currentLabel}>
        {truncateBranchLabel(currentLabel)}
      </span>
      <ArrowRight className="size-3.5 shrink-0 text-neutral-500 dark:text-neutral-400" strokeWidth={1.8} />
      <div ref={popoverRef} className="browser-shell-diff-branch-popover relative min-w-0 shrink">
        <button
          type="button"
          className={[
            'flex h-7 min-w-0 max-w-32 items-center gap-1 rounded-md px-1.5 text-[13px] font-normal text-neutral-800 transition-colors hover:bg-neutral-100 hover:text-neutral-950 dark:text-neutral-100 dark:hover:bg-neutral-800 dark:hover:text-white',
            open ? 'bg-neutral-100 text-neutral-950 dark:bg-neutral-800 dark:text-white' : '',
          ].join(' ')}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Compare against branch"
          title={`Compare against ${baseLabel}`}
          onClick={() => setOpen((current) => !current)}
        >
          <span className="min-w-0 truncate">{truncateBranchLabel(baseLabel)}</span>
          <ChevronDown className="size-3.5 shrink-0 text-neutral-500 dark:text-neutral-400" />
        </button>
      </div>
      {open ? (
        <ProjectGitBranchMenu
          branches={compareBranches}
          className="browser-shell-diff-branch-menu"
          classPrefix="browser-shell-chat-branch"
          currentBranch={baseLabel}
          isLoading={loading}
          pendingBranchName={null}
          searchError={error}
          showCreateBranch={false}
          style={menuStyle}
          onClose={() => setOpen(false)}
          onRetry={onRetry}
          onSelect={(branchName) => {
            onSelectBaseBranch(branchName)
            setOpen(false)
          }}
        />
      ) : null}
    </div>
  )
}

export function DiffScopeSelector({
  mode,
  onSelectMode,
}: {
  mode: ProjectGitDiffMode
  onSelectMode: (mode: ProjectGitDiffMode) => void
}) {
  const [open, setOpen] = React.useState(false)
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const activeOption = DIFF_SCOPE_OPTIONS.find(option => option.value === mode) ?? DIFF_SCOPE_OPTIONS[3]
  const closeMenu = React.useCallback(() => setOpen(false), [])

  useDismissablePopover({
    open,
    rootRef,
    onClose: closeMenu,
  })

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        className="flex h-7 items-center gap-1 rounded-md px-1.5 text-[13px] font-normal text-neutral-800 transition-colors hover:bg-neutral-100 dark:text-neutral-100 dark:hover:bg-neutral-800"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Diff range"
        onClick={() => setOpen(current => !current)}
      >
        <span>{activeOption.label}</span>
        <ChevronDown className="size-3.5 text-neutral-500 dark:text-neutral-400" />
      </button>
      {open ? (
        <div
          className="absolute left-0 top-full z-50 mt-1 min-w-32 rounded-xl border border-neutral-200 bg-white p-1 shadow-lg dark:border-neutral-800 dark:bg-neutral-950"
          role="menu"
        >
          {DIFF_SCOPE_OPTIONS.map(option => (
            <button
              key={option.value}
              type="button"
              className={[
                'flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left text-xs',
                option.enabled
                  ? 'text-neutral-900 hover:bg-neutral-100 dark:text-neutral-100 dark:hover:bg-neutral-800'
                  : 'cursor-default text-neutral-400 dark:text-neutral-600',
              ].join(' ')}
              disabled={!option.enabled}
              role="menuitemradio"
              aria-checked={option.value === mode}
              onClick={() => {
                if (option.enabled && isProjectGitDiffMode(option.value)) {
                  onSelectMode(option.value)
                }
                setOpen(false)
              }}
            >
              <span>{option.label}</span>
              {option.value === mode ? <Check className="size-3.5 shrink-0" /> : <span className="size-3.5 shrink-0" />}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function useDismissablePopover<T extends HTMLElement>({
  open,
  rootRef,
  onClose,
  onResize,
}: {
  open: boolean
  rootRef: React.RefObject<T | null>
  onClose: () => void
  onResize?: () => void
}) {
  React.useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return
      onClose()
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }

    window.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    if (onResize) window.addEventListener('resize', onResize)

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
      if (onResize) window.removeEventListener('resize', onResize)
    }
  }, [onClose, onResize, open, rootRef])
}

function isProjectGitDiffMode(value: ProjectGitDiffMode | 'last-turn'): value is ProjectGitDiffMode {
  return value === 'branch' || value === 'staged' || value === 'unstaged'
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function truncateBranchLabel(value: string): string {
  if (value.length <= 26) return value
  return `${value.slice(0, 10)}...${value.slice(-13)}`
}
