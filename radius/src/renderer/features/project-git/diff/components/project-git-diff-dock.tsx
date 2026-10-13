import * as React from 'react'
import { flushSync } from 'react-dom'

import { useColResizeCursor } from '@renderer/shared/hooks/use-col-resize-cursor'
import { useDragHandle } from '@renderer/shared/hooks/use-drag-handle'

import { registerTabDestroyedCleanup } from '@renderer/features/tabs/state/tab-destroyed-cleanup'

import { ProjectGitDiffDrawer } from './project-git-diff-drawer'
import {
  CLOSED_PROJECT_GIT_DIFF_DOCK_STATE,
  initialFilePathFromValue,
  normalizedProjectGitDockString,
  reconcileProjectGitDiffDockStateForProject,
  shouldAcceptProjectGitDiffToggle,
  turnFilesFromValue,
  turnIdFromValue,
  type ProjectGitDiffToggleDetail,
} from '../lib/project-git-diff-dock-state'
import type { ProjectGitDiffTurnFile } from '../lib/project-git-diff-panel-types'
import {
  evictProjectGitDiffDockEntry,
  updateProjectGitDiffDockEntry,
  type ProjectGitDiffDockStoreEntry,
} from '../lib/project-git-diff-dock-store'
import { useProjectGitDiffDockEntry } from '../hooks/use-project-git-diff-dock-entry'
import { useProjectGitDiffPrewarm } from '../hooks/use-project-git-diff-prewarm'

const DEFAULT_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX = 420
export const MIN_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX = 340
export const MAX_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX = 800
const MIN_PROJECT_GIT_DIFF_CONTENT_WIDTH_PX = 280

export interface ProjectGitDiffDockContextValue {
  canOpen: boolean
  projectPath: string | null
  projectLabel: string | null
  open: (options?: { initialFilePath?: string | null; conversationId?: string | null; turnId?: string | null; turnFiles?: ProjectGitDiffTurnFile[] }) => void
  toggle: () => void
  close: () => void
}

interface ProjectGitDiffDockLayoutContextValue extends ProjectGitDiffDockContextValue {
  isOpen: boolean
  initialFilePath: string | null
  conversationId: string | null
  turnId: string | null
  turnFiles: ProjectGitDiffTurnFile[]
  widthPx: number
  setWidthPx: (width: number) => void
}

interface ProjectGitDiffDockProviderProps {
  browserTabId: number
  projectPath?: string | null
  projectLabel?: string | null
  enabled?: boolean
  /**
   * Disambiguates providers that can coexist for the same browser tab
   * (the split cell and the chat side panel) in the persistent dock
   * store.
   */
  surface?: 'cell' | 'side-panel'
  children: React.ReactNode
}

const ProjectGitDiffDockContext = React.createContext<ProjectGitDiffDockLayoutContextValue | null>(null)

export function ProjectGitDiffDockProvider({
  browserTabId,
  projectPath,
  projectLabel,
  enabled = true,
  surface = 'cell',
  children,
}: ProjectGitDiffDockProviderProps) {
  const attachedProjectPath = enabled ? normalizedProjectGitDockString(projectPath) : null
  const attachedProjectLabel = enabled ? normalizedProjectGitDockString(projectLabel) : null
  const canOpen = Boolean(attachedProjectPath)
  // Open/width state outlives this provider (it unmounts on every
  // browser-tab switch) in a store keyed per tab; the entry dies with
  // the tab.
  const storeKey = `${surface}:${browserTabId}`
  const { dockState, widthPx } = useProjectGitDiffDockEntry(storeKey, DEFAULT_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX)
  const updateEntry = React.useCallback((
    updater: (entry: ProjectGitDiffDockStoreEntry) => ProjectGitDiffDockStoreEntry,
  ) => {
    updateProjectGitDiffDockEntry(storeKey, DEFAULT_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX, updater)
  }, [storeKey])

  React.useEffect(() => {
    registerTabDestroyedCleanup(
      browserTabId,
      `project-git-diff-dock:${storeKey}`,
      () => evictProjectGitDiffDockEntry(storeKey),
    )
  }, [browserTabId, storeKey])

  // Warm the diff while the dock is still closed: watch + enumerate as soon
  // as the project attaches, so first open paints the file list (with exact
  // hunk-stats heights) from the main-process cache instead of a spinner.
  useProjectGitDiffPrewarm(attachedProjectPath)

  // A dock left open for a previous project closes when a different
  // project attaches. Display already derives closed from the mismatch
  // (see `stateMatchesAttachedProject`); this stops the stale state from
  // resurrecting later. Transient detached renders (project extras not
  // hydrated yet) are skipped so they can't wipe persisted open state.
  React.useEffect(() => {
    if (!attachedProjectPath) return
    updateEntry((current) => {
      const reconciled = reconcileProjectGitDiffDockStateForProject(current.dockState, attachedProjectPath)
      return reconciled === current.dockState ? current : { ...current, dockState: reconciled }
    })
  }, [attachedProjectPath, updateEntry])

  const setWidthPx = React.useCallback((width: number) => {
    updateEntry((current) => ({ ...current, widthPx: width }))
  }, [updateEntry])

  const close = React.useCallback(() => {
    updateEntry((current) => ({ ...current, dockState: CLOSED_PROJECT_GIT_DIFF_DOCK_STATE }))
  }, [updateEntry])

  const open = React.useCallback((options?: { initialFilePath?: string | null; conversationId?: string | null; turnId?: string | null; turnFiles?: ProjectGitDiffTurnFile[] }) => {
    if (!attachedProjectPath) return
    updateEntry((current) => ({
      ...current,
      dockState: {
        open: true,
        initialFilePath: initialFilePathFromValue(options?.initialFilePath),
        projectPath: attachedProjectPath,
        projectLabel: attachedProjectLabel,
        conversationId: normalizedProjectGitDockString(options?.conversationId),
        turnId: turnIdFromValue(options?.turnId),
        turnFiles: turnFilesFromValue(options?.turnFiles),
      },
    }))
  }, [attachedProjectLabel, attachedProjectPath, updateEntry])

  const toggle = React.useCallback(() => {
    if (!attachedProjectPath) return
    updateEntry((current) => {
      if (current.dockState.open && current.dockState.projectPath === attachedProjectPath) {
        return { ...current, dockState: CLOSED_PROJECT_GIT_DIFF_DOCK_STATE }
      }
      return {
        ...current,
        dockState: {
          open: true,
          initialFilePath: null,
          projectPath: attachedProjectPath,
          projectLabel: attachedProjectLabel,
          conversationId: null,
          turnId: null,
          turnFiles: [],
        },
      }
    })
  }, [attachedProjectLabel, attachedProjectPath, updateEntry])

  React.useEffect(() => {
    const handleToggleDiffDrawer = (event: Event) => {
      const detail = event instanceof CustomEvent
        ? (event.detail as ProjectGitDiffToggleDetail | null)
        : null
      if (!shouldAcceptProjectGitDiffToggle(detail, { browserTabId, projectPath: attachedProjectPath })) return
      if (detail?.action === 'open') {
        open({ initialFilePath: detail.initialFilePath, conversationId: detail.conversationId, turnId: detail.turnId, turnFiles: detail.turnFiles })
        return
      }
      toggle()
    }

    window.addEventListener('browser-shell:project-git-diff-toggle', handleToggleDiffDrawer)
    return () => {
      window.removeEventListener('browser-shell:project-git-diff-toggle', handleToggleDiffDrawer)
    }
  }, [attachedProjectPath, browserTabId, open, toggle])

  const value = React.useMemo<ProjectGitDiffDockLayoutContextValue>(() => {
    const stateMatchesAttachedProject = dockState.open && dockState.projectPath === attachedProjectPath
    return {
      canOpen,
      projectPath: attachedProjectPath,
      projectLabel: attachedProjectLabel,
      isOpen: stateMatchesAttachedProject,
      initialFilePath: stateMatchesAttachedProject ? dockState.initialFilePath : null,
      conversationId: stateMatchesAttachedProject ? dockState.conversationId : null,
      turnId: stateMatchesAttachedProject ? dockState.turnId : null,
      turnFiles: stateMatchesAttachedProject ? dockState.turnFiles : [],
      widthPx,
      setWidthPx,
      open,
      toggle,
      close,
    }
  }, [
    attachedProjectLabel,
    attachedProjectPath,
    canOpen,
    close,
    dockState.initialFilePath,
    dockState.conversationId,
    dockState.turnId,
    dockState.turnFiles,
    dockState.open,
    setWidthPx,
    dockState.projectPath,
    open,
    toggle,
    widthPx,
  ])

  return (
    <ProjectGitDiffDockContext.Provider value={value}>
      {children}
    </ProjectGitDiffDockContext.Provider>
  )
}

export function useOptionalProjectGitDiffDock(): ProjectGitDiffDockContextValue | null {
  return React.useContext(ProjectGitDiffDockContext)
}

function useProjectGitDiffDockLayoutContext(): ProjectGitDiffDockLayoutContextValue | null {
  return React.useContext(ProjectGitDiffDockContext)
}

export function ProjectGitDiffDockLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const dock = useProjectGitDiffDockLayoutContext()
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const [rootWidthPx, setRootWidthPx] = React.useState(0)
  const [isResizeHandleHovered, setIsResizeHandleHovered] = React.useState(false)
  const dockOpen = Boolean(dock?.isOpen && dock.projectPath)
  const activeDockMinWidth = React.useMemo(() => {
    if (rootWidthPx <= 0) return MIN_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX
    const availableWidth = Math.max(0, rootWidthPx - MIN_PROJECT_GIT_DIFF_CONTENT_WIDTH_PX)
    return Math.min(MIN_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX, availableWidth)
  }, [rootWidthPx])
  const activeDockMaxWidth = React.useMemo(() => {
    const configuredMaxWidth = Math.max(activeDockMinWidth, MAX_PROJECT_GIT_DIFF_DRAWER_WIDTH_PX)
    if (rootWidthPx <= 0) return configuredMaxWidth
    const availableWidth = Math.max(0, rootWidthPx - MIN_PROJECT_GIT_DIFF_CONTENT_WIDTH_PX)
    return Math.max(activeDockMinWidth, Math.min(configuredMaxWidth, availableWidth))
  }, [activeDockMinWidth, rootWidthPx])
  const clampDockWidth = React.useCallback(
    (width: number) => Math.min(Math.max(width, activeDockMinWidth), activeDockMaxWidth),
    [activeDockMaxWidth, activeDockMinWidth],
  )
  const activeDockWidthPx = dockOpen && dock ? clampDockWidth(dock.widthPx) : 0
  const activeDockWidth = `${activeDockWidthPx}px`

  React.useEffect(() => {
    const root = rootRef.current
    if (!root || typeof ResizeObserver === 'undefined') return undefined
    const updateWidth = () => setRootWidthPx(root.clientWidth)
    updateWidth()
    const resizeObserver = new ResizeObserver(updateWidth)
    resizeObserver.observe(root)
    return () => resizeObserver.disconnect()
  }, [])

  const { isDragging: isResizingDock, onPointerDown: onDockResizePointerDown } = useDragHandle({
    axis: 'x',
    direction: 'inverted',
    getCurrentValue: () => activeDockWidthPx,
    onChange: (nextWidth) => {
      if (!dock) return
      flushSync(() => dock.setWidthPx(nextWidth))
    },
    clamp: clampDockWidth,
    disabled: !dockOpen || !dock,
  })

  useColResizeCursor(isResizingDock || isResizeHandleHovered)

  React.useEffect(() => {
    if (!isResizingDock) return undefined
    const previousUserSelect = document.body.style.userSelect
    const previousWebkitUserSelect = document.body.style.webkitUserSelect
    document.body.style.userSelect = 'none'
    document.body.style.webkitUserSelect = 'none'
    return () => {
      document.body.style.userSelect = previousUserSelect
      document.body.style.webkitUserSelect = previousWebkitUserSelect
    }
  }, [isResizingDock])

  return (
    <div
      ref={rootRef}
      data-project-git-diff-dock-layout=""
      data-native-diff-dock-open={dockOpen ? 'true' : 'false'}
      className="relative flex h-full min-h-0 flex-1 overflow-hidden"
      style={{ borderRadius: 'inherit' }}
    >
      <div
        data-project-git-diff-dock-content=""
        className="absolute inset-y-0 left-0 flex min-w-0 flex-col overflow-hidden"
        style={{
          borderRadius: 'inherit',
          right: activeDockWidth,
          transition: isResizingDock ? 'none' : 'right 180ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {children}
      </div>

      <div
        data-project-git-diff-dock-drawer=""
        className="absolute right-0 top-0 z-40 overflow-hidden"
        style={{
          width: activeDockWidth,
          bottom: 0,
          transition: isResizingDock ? 'none' : 'width 180ms cubic-bezier(0.22, 1, 0.36, 1)',
          pointerEvents: dockOpen ? 'auto' : 'none',
        }}
      >
        {dock ? (
          <ProjectGitDiffDrawer
            open={dockOpen}
            initialFilePath={dock.initialFilePath}
            projectPath={dock.projectPath}
            projectLabel={dock.projectLabel}
            conversationId={dock.conversationId}
            turnId={dock.turnId}
            turnFiles={dock.turnFiles}
          />
        ) : null}
      </div>

      {dockOpen && dock ? (
        <div
          data-project-git-diff-dock-resize-handle=""
          role="separator"
          aria-label="Resize diff viewer"
          aria-orientation="vertical"
          aria-valuemin={activeDockMinWidth}
          aria-valuemax={activeDockMaxWidth}
          aria-valuenow={activeDockWidthPx}
          className="group absolute top-0 z-50 w-4 cursor-col-resize"
          data-dragging={isResizingDock ? 'true' : 'false'}
          style={{
            right: `calc(${activeDockWidth} - 8px)`,
            bottom: 0,
            pointerEvents: 'auto',
          }}
          onPointerDown={(event) => {
            event.preventDefault()
            onDockResizePointerDown(event)
          }}
          onPointerEnter={() => setIsResizeHandleHovered(true)}
          onPointerLeave={() => setIsResizeHandleHovered(false)}
        />
      ) : null}

      {dockOpen && dock ? (
        <div
          data-project-git-diff-dock-resize-affordance=""
          className={`pointer-events-none absolute z-50 w-1 rounded-full bg-neutral-500/40 transition-opacity ${
            isResizingDock || isResizeHandleHovered ? 'opacity-100' : 'opacity-0'
          }`}
          style={{
            top: 16,
            right: `calc(${activeDockWidth} - 2px)`,
            bottom: 16,
          }}
        />
      ) : null}
    </div>
  )
}
