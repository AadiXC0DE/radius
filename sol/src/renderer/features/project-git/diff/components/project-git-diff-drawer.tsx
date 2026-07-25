import * as React from 'react'
import { AnimatePresence, motion, type Transition } from 'framer-motion'

import { ProjectGitDiffPanel } from './project-git-diff-panel'
import type { ProjectGitDiffTurnFile } from '../lib/project-git-diff-panel-types'

const PROJECT_GIT_DIFF_DRAWER_TRANSITION: Transition = {
  duration: 0.18,
  ease: [0.22, 1, 0.36, 1],
}

interface ProjectGitDiffDrawerProps {
  open: boolean
  initialFilePath?: string | null
  projectPath: string | null
  projectLabel?: string | null
  conversationId?: string | null
  turnId?: string | null
  turnFiles?: ProjectGitDiffTurnFile[]
}

export function ProjectGitDiffDrawer({
  open,
  initialFilePath,
  projectPath,
  projectLabel,
  conversationId,
  turnId,
  turnFiles,
}: ProjectGitDiffDrawerProps) {
  return (
    <AnimatePresence>
      {open && projectPath ? (
        <motion.aside
          key={projectPath}
          aria-label="Project diff drawer"
          className="flex h-full w-full overflow-hidden border-l bg-white dark:bg-neutral-950"
          style={{
            borderColor: 'var(--window-c-separator, #e5e5e5)',
            boxShadow: '-8px 0 24px rgba(15, 23, 42, 0.14)',
          }}
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={PROJECT_GIT_DIFF_DRAWER_TRANSITION}
        >
          <ProjectGitDiffPanel
            initialFilePath={initialFilePath}
            projectPath={projectPath}
            projectLabel={projectLabel}
            conversationId={conversationId}
            turnId={turnId}
            turnFiles={turnFiles}
          />
        </motion.aside>
      ) : null}
    </AnimatePresence>
  )
}
