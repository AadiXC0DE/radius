import * as React from 'react'
import { createPortal } from 'react-dom'
import { Check, FolderPlus, FolderX, Search } from 'lucide-react'

import type { NewtabRecentProject } from '@shared/internal-pages/newtab-commands'
import { WorkspaceIcon } from '@renderer/features/workspaces/components/workspace-icon'
import {
  filterRecentProjects,
  nextHighlightedIndex,
} from './project-dropdown.helpers'
import { logNewtabSplitDebug } from '../debug-log'
import { useDropdownLifecycle } from './use-dropdown-lifecycle'

interface ProjectDropdownProps {
  isOpen: boolean
  triggerRef: React.RefObject<HTMLButtonElement | null>
  recentProjects: ReadonlyArray<NewtabRecentProject>
  attachedProjectPath: string | null
  attachedProjectLabel: string | null
  menuId?: string
  portalOwnerId?: string
  onSelectRecentProject: (project: NewtabRecentProject) => void
  onPickProject: () => void
  onClearAttachedProject: () => void
  onDismiss: () => void
}

type FooterAction = {
  id: 'add' | 'clear'
  label: string
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>
  onSelect: () => void
  disabled?: boolean
}

const DROPDOWN_WIDTH = 280
const DROPDOWN_VERTICAL_GAP = 1
const VIEWPORT_PADDING = 8

function summarizeElement(node: EventTarget | Element | null | undefined) {
  if (!(node instanceof Element)) return null
  const rect = node.getBoundingClientRect()
  const style = window.getComputedStyle(node)
  return {
    tag: node.tagName,
    id: node.id || '',
    className: typeof node.className === 'string' ? node.className : '',
    text: (node.textContent || '').trim().slice(0, 80),
    hover: node.matches(':hover'),
    background: style.backgroundColor,
    color: style.color,
    pointerEvents: style.pointerEvents,
    zIndex: style.zIndex,
    rect: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    },
  }
}

function logProjectDropdown(label: string, data: Record<string, unknown> = {}) {
  logNewtabSplitDebug('project-dropdown', 'H9', label, data)
}

function logPointerEvent(label: string, event: React.PointerEvent | React.MouseEvent, extra: Record<string, unknown> = {}) {
  const elementAtPoint = document.elementFromPoint(event.clientX, event.clientY)
  logProjectDropdown(label, {
    eventType: event.type,
    clientX: Math.round(event.clientX),
    clientY: Math.round(event.clientY),
    target: summarizeElement(event.target),
    currentTarget: summarizeElement(event.currentTarget),
    elementFromPoint: summarizeElement(elementAtPoint),
    activeElement: summarizeElement(document.activeElement),
    ...extra,
  })
}

/**
 * The recent-projects dropdown that anchors below the project pill on the
 * newtab card. Renders through a portal to escape the project strip's
 * stacking context — otherwise the chat input's drop shadow (painted at a
 * higher z-index than `.newtab-controls`) covers the top of the panel and
 * makes it look anchored to the bottom of the shadow rather than the button.
 */
export function ProjectDropdown({
  isOpen,
  triggerRef,
  recentProjects,
  attachedProjectPath,
  attachedProjectLabel,
  menuId,
  portalOwnerId,
  onSelectRecentProject,
  onPickProject,
  onClearAttachedProject,
  onDismiss,
}: ProjectDropdownProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const dropdownRef = React.useRef<HTMLDivElement | null>(null)
  const {
    position,
    query,
    setQuery,
    highlightedIndex,
    setHighlightedIndex,
  } = useDropdownLifecycle({
    isOpen,
    triggerRef,
    dropdownRef,
    inputRef,
    width: DROPDOWN_WIDTH,
    verticalGap: DROPDOWN_VERTICAL_GAP,
    viewportPadding: VIEWPORT_PADDING,
    onDismiss,
  })

  const handleQueryChange = React.useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      setQuery(event.target.value)
      setHighlightedIndex(-1)
    },
    [setHighlightedIndex, setQuery],
  )

  const filteredProjects = React.useMemo(
    () => filterRecentProjects(recentProjects, query),
    [recentProjects, query],
  )

  React.useEffect(() => {
    logProjectDropdown(isOpen ? 'open' : 'closed', {
      menuId,
      portalOwnerId,
      position,
      highlightedIndex,
      trigger: summarizeElement(triggerRef.current),
      dropdown: summarizeElement(dropdownRef.current),
    })
  }, [dropdownRef, highlightedIndex, isOpen, menuId, portalOwnerId, position, triggerRef])

  React.useEffect(() => {
    if (!isOpen) return
    let lastLoggedAt = 0
    const handleDocumentPointerMove = (event: PointerEvent) => {
      const now = performance.now()
      if (now - lastLoggedAt < 100) return
      lastLoggedAt = now
      const dropdown = dropdownRef.current
      const elementAtPoint = document.elementFromPoint(event.clientX, event.clientY)
      const dropdownRect = dropdown?.getBoundingClientRect()
      const insideDropdownRect = Boolean(
        dropdownRect &&
          event.clientX >= dropdownRect.left &&
          event.clientX < dropdownRect.right &&
          event.clientY >= dropdownRect.top &&
          event.clientY < dropdownRect.bottom,
      )
      if (!insideDropdownRect && !dropdown?.contains(elementAtPoint)) return
      logProjectDropdown('document-pointermove-capture', {
        clientX: Math.round(event.clientX),
        clientY: Math.round(event.clientY),
        insideDropdownRect,
        target: summarizeElement(event.target),
        elementFromPoint: summarizeElement(elementAtPoint),
        dropdown: summarizeElement(dropdown),
        highlightedIndex,
      })
    }
    document.addEventListener('pointermove', handleDocumentPointerMove, true)
    return () => document.removeEventListener('pointermove', handleDocumentPointerMove, true)
  }, [dropdownRef, highlightedIndex, isOpen])

  const hasAttachedProject = Boolean(attachedProjectPath || attachedProjectLabel)

  const footerActions = React.useMemo<FooterAction[]>(
    () => [
      {
        id: 'add',
        label: 'Add new project',
        icon: FolderPlus,
        onSelect: onPickProject,
      },
      {
        id: 'clear',
        label: "Don't work in a project",
        icon: FolderX,
        onSelect: onClearAttachedProject,
        disabled: !hasAttachedProject,
      },
    ],
    [hasAttachedProject, onClearAttachedProject, onPickProject],
  )

  const enabledFooterActions = footerActions.filter((action) => !action.disabled)
  const navigableCount = filteredProjects.length + enabledFooterActions.length
  const projectCount = filteredProjects.length

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (navigableCount === 0) return
      setHighlightedIndex((prev) => nextHighlightedIndex(prev, 'next', navigableCount))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (navigableCount === 0) return
      setHighlightedIndex((prev) => nextHighlightedIndex(prev, 'previous', navigableCount))
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (highlightedIndex < 0) return
      if (highlightedIndex < projectCount) {
        const project = filteredProjects[highlightedIndex]
        if (project) onSelectRecentProject(project)
        return
      }
      const action = enabledFooterActions[highlightedIndex - projectCount]
      action?.onSelect()
    }
  }

  if (!isOpen || !position || typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={dropdownRef}
      className="newtab-project-dropdown"
      role="menu"
      data-newtab-menu={menuId}
      data-newtab-menu-owner={portalOwnerId}
      style={{
        position: 'fixed',
        top: position.top,
        left: position.left,
        width: DROPDOWN_WIDTH,
        maxHeight: Math.max(72, window.innerHeight - position.top - VIEWPORT_PADDING),
        overflowY: 'auto',
      }}
    >
      <div className="newtab-project-dropdown-search">
        <Search size={14} strokeWidth={1.8} aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={handleQueryChange}
          onKeyDown={handleKeyDown}
          placeholder="Search projects"
          spellCheck={false}
          autoComplete="off"
        />
      </div>

      <div className="newtab-project-dropdown-list" onMouseLeave={() => setHighlightedIndex(-1)}>
        {filteredProjects.length === 0 ? (
          <div className="newtab-project-dropdown-empty">
            {recentProjects.length === 0 ? 'No recent projects' : 'No matching projects'}
          </div>
        ) : (
          filteredProjects.map((project, index) => {
            const isSelected = project.path === attachedProjectPath
            const isHighlighted = index === highlightedIndex
            return (
              <button
                key={project.path}
                type="button"
                role="menuitem"
                title={project.path}
                className={`newtab-project-dropdown-item${isHighlighted ? ' is-highlighted' : ''}`}
                onClick={() => onSelectRecentProject(project)}
                onPointerMove={(event) => logPointerEvent('project-row-pointermove', event, {
                  index,
                  projectPath: project.path,
                  isHighlighted,
                  highlightedIndex,
                })}
                onMouseEnter={(event) => {
                  logPointerEvent('project-row-mouseenter', event, {
                    index,
                    projectPath: project.path,
                    wasHighlighted: isHighlighted,
                    highlightedIndex,
                  })
                  setHighlightedIndex(index)
                }}
              >
                <WorkspaceIcon
                  fallback="folder-closed"
                  size={14}
                  strokeWidth={1.8}
                  workspace={project}
                />
                <span className="newtab-project-dropdown-item-name">{project.name}</span>
                {isSelected ? (
                  <Check
                    size={14}
                    strokeWidth={2}
                    aria-hidden="true"
                    className="newtab-project-dropdown-item-check"
                  />
                ) : null}
              </button>
            )
          })
        )}
      </div>

      <div className="newtab-project-dropdown-divider" aria-hidden="true" />

      <div className="newtab-project-dropdown-footer">
        {footerActions.map((action) => {
          const Icon = action.icon
          const enabledIndex = enabledFooterActions.indexOf(action)
          const navIndex = enabledIndex === -1 ? -1 : projectCount + enabledIndex
          const isHighlighted = navIndex !== -1 && highlightedIndex === navIndex
          return (
            <button
              key={action.id}
              type="button"
              role="menuitem"
              disabled={action.disabled}
              className={`newtab-project-dropdown-item${isHighlighted ? ' is-highlighted' : ''}`}
              onClick={action.onSelect}
              onPointerMove={(event) => logPointerEvent('footer-row-pointermove', event, {
                actionId: action.id,
                navIndex,
                isHighlighted,
                highlightedIndex,
              })}
              onMouseEnter={(event) => {
                logPointerEvent('footer-row-mouseenter', event, {
                  actionId: action.id,
                  navIndex,
                  wasHighlighted: isHighlighted,
                  highlightedIndex,
                })
                if (navIndex !== -1) setHighlightedIndex(navIndex)
              }}
            >
              <Icon size={14} strokeWidth={1.8} aria-hidden="true" />
              <span className="newtab-project-dropdown-item-name">{action.label}</span>
            </button>
          )
        })}
      </div>
    </div>,
    document.body,
  )
}
