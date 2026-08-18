import { parseProjectGitDiffPageUrl } from '../internal-pages/urls'

export type ChatReviewDiffTargetSource =
  | 'projectPath'
  | 'diff-url'
  | 'cwdPath'
  | 'workspaceRootPath'
  | 'sourceProjectPath'
  | 'persistenceRootPath'

export interface ChatReviewDiffTargetInput {
  identity: {
    projectPath?: string | null
    projectLabel?: string | null
    cwdPath?: string | null
    workspaceRootPath?: string | null
    sourceProjectPath?: string | null
    persistenceRootPath?: string | null
  }
  currentBrowserTabUrl?: string | null
}

export interface ChatReviewDiffTarget {
  projectPath: string
  projectLabel: string | null
  source: ChatReviewDiffTargetSource
}

function normalizedPath(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? ''
  return normalized ? normalized : null
}

function targetFromPath(
  path: string | null,
  source: ChatReviewDiffTargetSource,
  projectLabel: string | null,
): ChatReviewDiffTarget | null {
  return path ? { projectPath: path, projectLabel, source } : null
}

export function resolveChatReviewDiffTarget({
  identity,
  currentBrowserTabUrl,
}: ChatReviewDiffTargetInput): ChatReviewDiffTarget | null {
  const projectLabel = identity.projectLabel?.trim() || null

  const projectTarget = targetFromPath(normalizedPath(identity.projectPath), 'projectPath', projectLabel)
  if (projectTarget) return projectTarget

  const diffPage = parseProjectGitDiffPageUrl(currentBrowserTabUrl)
  const diffProjectPath = normalizedPath(diffPage?.projectPath)
  if (diffProjectPath) {
    return {
      projectPath: diffProjectPath,
      projectLabel: projectLabel ?? diffPage?.projectLabel?.trim() ?? null,
      source: 'diff-url',
    }
  }

  return targetFromPath(normalizedPath(identity.cwdPath), 'cwdPath', projectLabel)
    ?? targetFromPath(normalizedPath(identity.workspaceRootPath), 'workspaceRootPath', projectLabel)
    ?? targetFromPath(normalizedPath(identity.sourceProjectPath), 'sourceProjectPath', projectLabel)
    ?? targetFromPath(normalizedPath(identity.persistenceRootPath), 'persistenceRootPath', projectLabel)
}
