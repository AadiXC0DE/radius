import * as React from 'react'
import { Folder, GitBranch } from 'lucide-react'

import type { NewtabRecentProject } from '@shared/internal-pages/newtab-commands'
import type { ProjectDetailCardPosition } from './project-dropdown.helpers'
import { projectBranchLabel } from './project-dropdown.helpers'

interface ProjectDetailCardProps {
  id: string
  project: NewtabRecentProject
  position: ProjectDetailCardPosition
}

export function ProjectDetailCard({ id, project, position }: ProjectDetailCardProps) {
  return (
    <div
      id={id}
      role="tooltip"
      className="newtab-project-detail-card"
      style={{ left: position.left, top: position.top }}
    >
      <div className="newtab-project-detail-card-row is-branch">
        <GitBranch size={14} strokeWidth={1.8} aria-hidden="true" />
        <span>{projectBranchLabel(project)}</span>
      </div>
      <div className="newtab-project-detail-card-row is-path">
        <Folder size={14} strokeWidth={1.8} aria-hidden="true" />
        <span>{project.path}</span>
      </div>
    </div>
  )
}
