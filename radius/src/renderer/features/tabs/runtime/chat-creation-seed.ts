import { withChatCreationSeed, isChatCreationUrl, chatCreationScopeKey } from '@shared/chat/chat-creation-seed'
import { withNewtabPresentationSeed } from '@shared/internal-pages/newtab-presentation-seed'
import { rendererAgentAuthStatusStore } from '@renderer/features/chat/host/renderer-agent-auth-status-store'
import { rendererProfilesStore } from '@renderer/features/profiles/state/renderer-profiles-store'
import { settingsPreferencesStore } from '@renderer/features/settings/state/settings-preferences-store'
import { getCachedProjectGitSurfaceStatus } from '../internal-pages/project-git-surface-state'
import { browserShellTabExtrasFromMetadata, type BrowserShellTabExtras } from '../state/tab-extras-store'
import { setNewChatLoadTargetResolver } from './new-chat-load-target'
import {
  buildNewtabPresentationSeed,
  newtabPresentationSeedWithRuntimePatch,
  tabScopedNewtabPresentationSeed,
} from './newtab-presentation-seed'
import { parseChatPageUrl } from '@shared/chat/chat-url'
import { isNewtabUrl } from '@shared/internal-pages/urls'
import type { NewtabPresentationSeed } from '@shared/internal-pages/newtab-presentation-seed'
import { rendererChatRuntimeService } from '@renderer/features/chat/host/renderer-chat-runtime-service'
import { rendererChatHostStore } from '@renderer/features/chat/host/renderer-chat-host-store'
import { findConversationById } from '@renderer/features/chat/host/browser-shell-chat-host-selectors'
import { rendererNewtabCommandService } from './renderer-newtab-command-service'
import { resolveWorkspaceKind } from '@renderer/features/workspaces/lib/workspace-metadata'

function sameRuntime(left: NewtabPresentationSeed['runtime']['selection'], right: typeof left): boolean {
  return left.provider === right.provider && left.model === right.model
    && left.credentialSource === right.credentialSource
    && left.intelligenceLevel === right.intelligenceLevel && left.speed === right.speed
    && left.permissionMode === right.permissionMode && left.chatMode === right.chatMode
}

/**
 * The seed a chat URL should boot with. A conversation the host already
 * knows boots on its own runtime (which for a new chat in a project is that
 * project's remembered pick); everything else boots on the shared default.
 */
export function chatPresentationSeedForUrl(
  rawUrl: string,
  seed: NewtabPresentationSeed | null | undefined,
): NewtabPresentationSeed | null {
  if (!seed) return null
  const chatId = parseChatPageUrl(rawUrl)
  if (!chatId) return seed
  const state = rendererChatHostStore.getSnapshot()
  if (!state.runtimeByConversationId[chatId] && !findConversationById(state, chatId)) return seed
  // Always the chat's own seed, even when it equals the shared default: an
  // unmarked seed lets the page prefer what it last remembered for this chat,
  // which is stale once the model changed from another surface (a side chat).
  return tabScopedNewtabPresentationSeed(seed, rendererChatRuntimeService.getRuntimeSelection(chatId))
}

/** A project's own remembered pick. Chats outside projects already boot on the shared seed. */
function projectSeededRuntime(extras: BrowserShellTabExtras) {
  if (!extras.projectPath) return null
  const scope = { projectPath: extras.projectPath, sourceProjectPath: extras.sourceProjectPath }
  const seed = rendererChatRuntimeService.getNewChatSeed(scope)
  const shared = rendererChatRuntimeService.getNewChatSeed(null)
  return seed && (!shared || !sameRuntime(seed, shared)) ? seed : null
}

function currentProfileSeed(extras: BrowserShellTabExtras): NewtabPresentationSeed | null {
  const profiles = rendererProfilesStore.getSnapshot()
  const profile = extras.profileId
    ? profiles.profiles.find(candidate => candidate.id === extras.profileId)
      ?? (profiles.currentProfile?.id === extras.profileId ? profiles.currentProfile : null)
    : profiles.currentProfile
  return profile
    ? buildNewtabPresentationSeed(profile, settingsPreferencesStore.getSnapshot(), rendererAgentAuthStatusStore.getSnapshot().statuses)
    : null
}

/**
 * First paint for a new chat tab born in a project: when that project has its
 * own remembered pick, the tab boots on it instead of the shared default.
 */
export function withProjectChatPresentation(rawUrl: string, extras: BrowserShellTabExtras = {}): string {
  if (extras.startChatRuntime || parseChatPageUrl(rawUrl) || (!isNewtabUrl(rawUrl) && !isChatCreationUrl(rawUrl))) return rawUrl
  const selection = projectSeededRuntime(extras)
  const defaults = selection ? currentProfileSeed(extras) : null
  return selection && defaults
    ? withNewtabPresentationSeed(rawUrl, tabScopedNewtabPresentationSeed(defaults, selection))
    : rawUrl
}

export function seedChatCreation(rawUrl: string, extras: BrowserShellTabExtras = {}): string {
  if (!isChatCreationUrl(rawUrl)) return rawUrl
  // A pane with no source pane to copy starts on its project's remembered pick.
  const projectRuntime = extras.startChatRuntime ? null : projectSeededRuntime(extras)
  if (projectRuntime) extras = { ...extras, startChatRuntime: projectRuntime, startChatRuntimePinned: true }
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

// Every tab created with project metadata (project commands, CLI and split
// panes) goes through the tab manager, which knows nothing about chats. This
// is the one place such a tab gets its first-paint runtime.
setNewChatLoadTargetResolver((targetUrl, metadata) => (
  withProjectChatPresentation(targetUrl, browserShellTabExtrasFromMetadata(metadata) ?? {})
))
