import { encodeGroupId } from '@sandbox-technologies/radius-cli/protocol'
import { rendererAgentAuthStatusStore } from '@renderer/features/chat/host/renderer-agent-auth-status-store'
import { rendererNativeSidechatSurfaceService } from '@renderer/features/chat/host/renderer-native-sidechat-surface-service'
import { resolveInitialRuntimeSelection } from '@renderer/features/chat/runtime/browser-shell-runtime-selection'
import { settingsPreferencesStore } from '@renderer/features/settings/state/settings-preferences-store'
import { skillsStore } from '@renderer/features/skills/state/skills-store'
import {
  postGlobalSnapshotToNewtabPage,
  postTabSnapshotToNewtabPage,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge'
import { subscribeToNewtabReady } from '@renderer/features/tabs/internal-pages/newtab-events'
import {
  archivedProjectsStore,
  recentProjectsStore,
} from '@renderer/features/tabs/state/recent-projects-store'
import { browserShellTabExtrasStore } from '@renderer/features/tabs/state/tab-extras-store'
import { RendererNewtabSnapshotService } from './renderer-newtab-snapshot-service'

export const rendererNewtabSnapshotService = new RendererNewtabSnapshotService({
  agentAuth: rendererAgentAuthStatusStore,
  archivedProjects: archivedProjectsStore,
  auxiliarySurface: rendererNativeSidechatSurfaceService,
  available: () => typeof window !== 'undefined',
  encodeGroupId,
  postGlobal: postGlobalSnapshotToNewtabPage,
  postTab: postTabSnapshotToNewtabPage,
  recentProjects: recentProjectsStore,
  resolveInitialRuntimeSelection,
  settings: settingsPreferencesStore,
  skills: skillsStore,
  subscribeReady: subscribeToNewtabReady,
  tabExtras: browserShellTabExtrasStore,
  timers: {
    clearTimeout: (handle) => window.clearTimeout(handle as number),
    setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
  },
})
