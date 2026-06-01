import { channel, defineInternalPage } from '@shared/internal-pages/define'
import type { MentionContextDescriptor } from '@inspector/contracts'
import type {
  ProjectGitRequestKind,
  ProjectGitStatusResponse,
} from '@shared/project-git/contracts'
import type { BrowserShellSkillConfig } from '@shared/skills/contracts'
import type { DefaultChatAgent } from '@shared/settings/contracts'
import type { NewtabStartChatRuntime } from '../newtab-commands'

export interface NewtabProjectGitRequestMetadata {
  requestId?: number
  requestKind?: ProjectGitRequestKind
}

export const NEWTAB_ATTACHED_PROJECT_PLACEHOLDER_PATH = '__attached__'

/**
 * App-global newtab snapshot. Identical for every mounted newtab page
 * because none of these fields depend on the bound tab. Pushed any time
 * the underlying renderer-side stores (`skillsStore`,
 * `recentProjectsStore`, settings preferences) change.
 */
export interface NewtabGlobalSnapshot {
  skills: BrowserShellSkillConfig[]
  recentProjects: Array<{ path: string; name: string; lastOpened: number }>
  defaultChatAgent: DefaultChatAgent
}

/**
 * Tab-scoped newtab snapshot. Pushed per webContents and re-fires only
 * when the bound tab's extras change. Mirrors
 * `browserShellTabExtrasStore` for the active newtab tab.
 *
 * Project-git status stays on its dedicated `project-branches:updated`
 * channel: the branch-checkout / commit-checkout flow carries a
 * `requestId` round-trip that the snapshot model can't preserve without
 * duplicating responses, so the existing `useNewtabProjectGitBridge`
 * keeps owning that round-trip end-to-end.
 */
export interface NewtabTabSnapshot {
  projectAttachment: {
    projectPath: string | null
    projectLabel: string | null
  }
}

// Contract for `browser-shell://newtab`. Adding a new message:
//   1. Add the channel to `pageMessages` (page → host) or `hostMessages`
//      (host → page) below. The payload type goes inside `channel<T>()`.
//   2. Implement the handler on the receiving side via `useInternalPageHost`
//      (host) or `useContentViewPage` (page). The TypeScript compiler will
//      flag any drift, including missing handlers and payload mismatches.
// No edit to the registration code or the bridge allowlists is required —
// those derive from this contract automatically.
export const NEWTAB_PAGE = defineInternalPage({
  scheme: 'browser-shell',
  pattern: '/newtab',
  outputDir: 'newtab',
  pageMessages: {
    'newtab:ready':    channel<{ url: string | null }>(),
    'newtab:clipboard-read-request': channel<{ requestId: string }>(),
    'newtab:open-url': channel<{ url: string }>(),
    // Sent when the user submits a non-URL prompt that should kick off a
    // chat conversation rather than a Google search. The host turns the
    // current tab into a fullscreen chat surface and seeds the prompt as the
    // first message.
    'newtab:start-chat': channel<{
      prompt: string
      runtime?: NewtabStartChatRuntime
      mentionContexts?: MentionContextDescriptor[]
      htmlContent?: string
    }>(),
    'newtab:attach-files': channel<Record<string, never>>(),
    'newtab:attach-project': channel<Record<string, never>>(),
    'newtab:remove-project': channel<Record<string, never>>(),
    'newtab:project-branches-refresh': channel<{ projectPath: string | null } & NewtabProjectGitRequestMetadata>(),
    'newtab:project-branch-checkout': channel<{ projectPath: string | null; branchName: string } & NewtabProjectGitRequestMetadata>(),
    'newtab:project-branch-create-checkout': channel<{ projectPath: string | null; branchName: string } & NewtabProjectGitRequestMetadata>(),
    'newtab:project-branch-commit-checkout': channel<{ projectPath: string | null; branchName: string; message: string; includeUnstaged?: boolean } & NewtabProjectGitRequestMetadata>(),
    // Sent when the user picks an existing project from the dropdown's
    // recent-projects list. The host attaches it directly without showing a
    // native picker dialog.
    'newtab:select-recent-project': channel<{
      path: string
      label: string
    }>(),
  },
  hostMessages: {
    'theme:changed':    channel<{ theme: 'light' | 'dark' }>(),
    // Pushed whenever the active profile or its colour changes. The page uses
    // `colorHex` to tint accents (e.g. the omnibox halo) so it visually
    // matches the chrome wash even though it lives in a separate document.
    'profiles:updated': channel<{
      profileId: string
      colorId: string
      colorHex: string
    }>(),
    'file-attachment:updated': channel<{
      fileNames: string[]
    }>(),
    // Project-git status keeps its own dedicated channel because its
    // checkout / commit-checkout flow carries a `requestId` round-trip
    // that the single-shot snapshot model can't preserve.
    'project-branches:updated': channel<ProjectGitStatusResponse>(),
    // App-global and per-tab snapshots are delivered via DOM events
    // (NEWTAB_GLOBAL_SNAPSHOT_DOM_EVENT / NEWTAB_TAB_SNAPSHOT_DOM_EVENT)
    // dispatched directly into the newtab webContents, not via this
    // typed channel. The DOM-event path is reliable even before the
    // contentview's typed bridge finishes wiring on mount.
    'newtab:focus-input': channel<Record<string, never>>(),
    'newtab:clipboard-read-response': channel<{
      requestId: string
      text: string
      error?: string
    }>(),
  },
})

export type NewtabPage = typeof NEWTAB_PAGE
