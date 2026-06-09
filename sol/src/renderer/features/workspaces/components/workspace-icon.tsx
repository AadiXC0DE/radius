import type { CSSProperties } from 'react'
import { Folder, FolderClosed, FolderPlus, Split } from 'lucide-react'

import {
  isWorktreeWorkspace,
  type BrowserShellWorkspaceMetadata,
} from '@renderer/features/workspaces/lib/workspace-metadata'

type WorkspaceIconFallback = 'folder' | 'folder-closed' | 'folder-plus'

interface WorkspaceIconProps {
  className?: string
  fallback?: WorkspaceIconFallback
  size?: number
  strokeWidth?: number
  style?: CSSProperties
  workspace?: BrowserShellWorkspaceMetadata | null
}

function fallbackIconFor(kind: WorkspaceIconFallback) {
  if (kind === 'folder-closed') return FolderClosed
  if (kind === 'folder-plus') return FolderPlus
  return Folder
}

export function WorkspaceIcon({
  className,
  fallback = 'folder',
  size = 14,
  strokeWidth = 1.8,
  style,
  workspace,
}: WorkspaceIconProps) {
  if (isWorktreeWorkspace(workspace)) {
    return (
      <Split
        aria-hidden="true"
        className={className}
        size={size}
        strokeWidth={strokeWidth}
        style={{ ...style, transform: 'rotate(90deg)' }}
      />
    )
  }

  const Icon = fallbackIconFor(fallback)
  return (
    <Icon
      aria-hidden="true"
      className={className}
      size={size}
      strokeWidth={strokeWidth}
      style={style}
    />
  )
}
