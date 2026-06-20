import * as React from 'react'
import { createPortal } from 'react-dom'

import {
  ProjectGitBranchMenu,
  type ProjectGitBranchMenuProps,
} from '@renderer/features/project-git/components/project-git-branch-menu'
import { useDropdownLifecycle } from './use-dropdown-lifecycle'

type ProjectGitBranchMenuPortalProps = Omit<ProjectGitBranchMenuProps, 'inputRef' | 'menuRef' | 'style'> & {
  isOpen: boolean
  triggerRef: React.RefObject<HTMLButtonElement | null>
}

const DROPDOWN_WIDTH = 296
const DROPDOWN_VERTICAL_GAP = 1
const VIEWPORT_PADDING = 8

export function ProjectGitBranchMenuPortal({
  isOpen,
  triggerRef,
  ...menuProps
}: ProjectGitBranchMenuPortalProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const dropdownRef = React.useRef<HTMLDivElement | null>(null)
  const { position } = useDropdownLifecycle({
    isOpen,
    triggerRef,
    dropdownRef,
    inputRef,
    width: DROPDOWN_WIDTH,
    verticalGap: DROPDOWN_VERTICAL_GAP,
    viewportPadding: VIEWPORT_PADDING,
    onDismiss: menuProps.onClose ?? (() => {}),
  })

  if (!isOpen || !position || typeof document === 'undefined') return null

  return createPortal(
    <ProjectGitBranchMenu
      {...menuProps}
      inputRef={inputRef}
      menuRef={dropdownRef}
      style={{
        position: 'fixed',
        top: position.top,
        left: position.left,
        width: DROPDOWN_WIDTH,
        maxHeight: Math.max(72, window.innerHeight - position.top - VIEWPORT_PADDING),
        overflow: 'hidden',
      }}
    />,
    document.body,
  )
}
