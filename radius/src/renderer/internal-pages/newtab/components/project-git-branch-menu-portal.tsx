import * as React from 'react'
import { createPortal } from 'react-dom'

import {
  ProjectGitBranchMenu,
  type ProjectGitBranchMenuProps,
} from '@renderer/features/project-git/components/project-git-branch-menu'
import { useDropdownLifecycle } from './use-dropdown-lifecycle'

type ProjectGitBranchMenuPortalProps = Omit<ProjectGitBranchMenuProps, 'inputRef' | 'menuRef' | 'style'> & {
  isOpen: boolean
  placement?: 'above' | 'below'
  triggerRef: React.RefObject<HTMLButtonElement | null>
}

const DROPDOWN_WIDTH = 296
const DROPDOWN_MAX_HEIGHT = 280
const DROPDOWN_VERTICAL_GAP = 1
const VIEWPORT_PADDING = 8

export function ProjectGitBranchMenuPortal({
  isOpen,
  placement = 'below',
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

  const opensAbove = placement === 'above'
  const triggerTop = triggerRef.current?.getBoundingClientRect().top ?? position.top
  const menuTop = opensAbove ? triggerTop - DROPDOWN_VERTICAL_GAP : position.top
  const availableHeight = opensAbove
    ? menuTop - VIEWPORT_PADDING
    : window.innerHeight - menuTop - VIEWPORT_PADDING
  const maxHeight = Math.max(72, Math.min(DROPDOWN_MAX_HEIGHT, availableHeight))

  return createPortal(
    <ProjectGitBranchMenu
      {...menuProps}
      inputRef={inputRef}
      menuRef={dropdownRef}
      style={{
        position: 'fixed',
        top: menuTop,
        left: position.left,
        width: DROPDOWN_WIDTH,
        maxHeight,
        overflow: 'hidden',
        transform: opensAbove ? 'translateY(-100%)' : undefined,
      }}
    />,
    document.body,
  )
}
