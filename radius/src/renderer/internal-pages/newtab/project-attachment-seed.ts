import { NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH, type NewtabTabSnapshot } from '@shared/internal-pages/contracts/chat'

export type ProjectAttachmentSource = {
  query?: { projectAttached?: string; projectLabel?: string; worktreeStatus?: string } | null
} | null | undefined

const NO_PROJECT_ATTACHMENT: NewtabTabSnapshot['projectAttachment'] = {
  projectPath: null,
  projectLabel: null,
}

export function parseProjectAttachmentFromQuery(
  info: ProjectAttachmentSource,
): NewtabTabSnapshot['projectAttachment'] {
  const projectLabel = info?.query?.projectLabel?.trim() || null
  const projectAttached = info?.query?.projectAttached === '1' && Boolean(projectLabel)
  if (!projectAttached) return NO_PROJECT_ATTACHMENT
  const worktreeStatus = info?.query?.worktreeStatus
  return {
    projectPath: NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH,
    projectLabel,
    ...((worktreeStatus === 'ready' ||
      worktreeStatus === 'creating' ||
      worktreeStatus === 'failed' ||
      worktreeStatus === 'deleting')
      ? { workspaceKind: 'worktree' as const, worktreeStatus }
      : {}),
  }
}

export function initialProjectAttachmentSource(
  info: ProjectAttachmentSource,
  search: string,
): ProjectAttachmentSource {
  // The page URL is available before the asynchronous internal-page bridge.
  if (info) return info
  const query = new URLSearchParams(search)
  return { query: {
    projectAttached: query.get('projectAttached') ?? undefined,
    projectLabel: query.get('projectLabel') ?? undefined,
    worktreeStatus: query.get('worktreeStatus') ?? undefined,
  } }
}

