import { withChatCreationSeed, isChatCreationUrl, chatCreationScopeKey } from '@shared/chat/chat-creation-seed'
import { withNewtabPresentationSeed } from '@shared/internal-pages/newtab-presentation-seed'
import { rendererAgentAuthStatusStore } from '@renderer/features/chat/host/renderer-agent-auth-status-store'
import { rendererProfilesStore } from '@renderer/features/profiles/state/renderer-profiles-store'
import { settingsPreferencesStore } from '@renderer/features/settings/state/settings-preferences-store'
import { getCachedProjectGitSurfaceStatus } from '../internal-pages/project-git-surface-state'
import type { BrowserShellTabExtras } from '../state/tab-extras-store'
import { buildNewtabPresentationSeed, newtabPresentationSeedWithRuntimePatch } from './newtab-presentation-seed'
import { rendererNewtabCommandService } from './renderer-newtab-command-service'
import { resolveWorkspaceKind } from '@renderer/features/workspaces/lib/workspace-metadata'

export function seedChatCreation(rawUrl: string, extras: BrowserShellTabExtras = {}): string {
  if (!isChatCreationUrl(rawUrl)) return rawUrl
  const profiles = rendererProfilesStore.getSnapshot()
  const profile = extras.profileId
    ? profiles.profiles.find(candidate => candidate.id === extras.profileId)
      ?? (profiles.currentProfile?.id === extras.profileId ? profiles.currentProfile : null)
    : profiles.currentProfile
  const defaults = profile ? buildNewtabPresentationSeed(profile, settingsPreferencesStore.getSnapshot(), rendererAgentAuthStatusStore.getSnapshot().statuses) : null
  const presentation = defaults && extras.startChatRuntime
    ? newtabPresentationSeedWithRuntimePatch(defaults, extras.startChatRuntime) : defaults
  const url = presentation ? withNewtabPresentationSeed(rawUrl, presentation) : rawUrl
  const git = extras.projectPath ? getCachedProjectGitSurfaceStatus(extras.projectPath)?.response : null
  const status = rendererNewtabCommandService.getCachedDefaultBrowserPresentation()
  return withChatCreationSeed(url, {
    version: 1, generation: crypto.randomUUID(),
    ...(extras.startChatRuntime ? { runtimeInherited: true } : {}),
    project: extras.projectPath ? { scopeKey: chatCreationScopeKey(extras.projectPath), label: extras.projectLabel || extras.projectPath.split('/').filter(Boolean).at(-1) || 'Project',
      workspaceKind: resolveWorkspaceKind(extras) ?? 'project',
      ...(extras.worktreeStatus ? { status: extras.worktreeStatus } : {}) } : null,
    branch: git?.currentBranch ?? null,
    branchResolved: git?.success === true,
    defaultBrowserPrompt: status ? (status.isDefault || !status.canPrompt ? 'dismissed' : 'visible') : 'unknown',
  })
}
