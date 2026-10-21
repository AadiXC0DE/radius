import type { RadiusAgentHostBrowserHarnessControlLease } from '@shared/agent-runtime/agent-host-contracts'

export const AGENT_TABS_USER_CONTROL_CHANNEL = 'browser-shell:agent-tabs:user-control'

export type AgentTabUserControlRequest = {
  controlLease: RadiusAgentHostBrowserHarnessControlLease
  action: 'take-control' | 'stop'
}

export type AgentTabUserControlResponse = { ok: boolean; error?: string }

export const AGENT_TABS_COMMAND_CHANNEL = 'browser-shell:agent-tabs:command'
export const AGENT_TABS_REPLY_CHANNEL_PREFIX = 'browser-shell:agent-tabs:reply'
export const AGENT_TABS_ERROR_UNAVAILABLE = 'agent-tabs/unavailable'

export type AgentTabsErrorCode = typeof AGENT_TABS_ERROR_UNAVAILABLE

export type AgentTabOwnership = 'owned' | 'borrowed'
export type AgentTabControlState = 'active' | 'stale'

export type AgentTabIdentity = {
  tabId: string
  browserTabId: string
  browserWindowId: string | null
  targetId: string | null
  targetWebContentsId: number | null
}

export type AgentTabControl =
  | {
      status: 'ready'
      targetId: string
      targetWebContentsId: number
    }
  | {
      status: 'unresolved'
      reason: string
    }

export type AgentTabSnapshot = {
  identity: AgentTabIdentity
  tabId: string
  browserTabId: string
  browserWindowId?: string | null
  /**
   * Renderer-side tab/contentview handle id. This is useful for tab UI
   * operations, but it is not necessarily the same id as the main-process
   * WebContents target controlled by the browser harness.
   */
  targetId: string | null
  targetWebContentsId?: number | null
  title: string
  url: string
  favicon?: string
  active: boolean
  agentSelected?: boolean
  ownership: AgentTabOwnership | null
  groupId: string | null
  control: AgentTabControl
}

export type AgentTabsOpenCommand = {
  kind: 'open'
  url?: string
  background?: boolean
  groupTitle?: string
}

export type AgentTabsClaimCommand = {
  kind: 'claim'
  tabId?: string
  browserTabId?: string
  targetId?: string
  url?: string
}

export type AgentTabsResolveCommand = {
  kind: 'resolve'
  tabId?: string
  browserTabId?: string
  targetId?: string
  url?: string
}

export type AgentTabsCommitClaimCommand = {
  kind: 'commitClaim'
  tabId?: string
  browserTabId?: string
  targetId?: string
  url?: string
}

export type AgentTabsReleaseCommand = {
  kind: 'release'
  tabId?: string
  browserTabId?: string
  targetId?: string
  closeOwned?: boolean
  ownerId?: string
}

export type AgentTabsListCommand = {
  kind: 'list'
}

export type AgentTabsSetControlStateCommand = {
  kind: 'setControlState'
  state: AgentTabControlState
  ownerId?: string
}

export type AgentTabsReleaseOwnerCommand = {
  kind: 'releaseOwner'
  ownerId?: string
}

export type AgentTabsCommandPayload =
  | AgentTabsOpenCommand
  | AgentTabsClaimCommand
  | AgentTabsResolveCommand
  | AgentTabsCommitClaimCommand
  | AgentTabsReleaseCommand
  | AgentTabsListCommand
  | AgentTabsSetControlStateCommand
  | AgentTabsReleaseOwnerCommand

export type AgentTabsCommand = AgentTabsCommandPayload & {
  requestId: string
  /**
   * Present when the command runs inside an active browser harness turn.
   * Session-lifecycle commands (e.g. releasing agent tabs when a conversation
   * is disposed) run after the turn ended and carry no lease.
   */
  controlLease?: RadiusAgentHostBrowserHarnessControlLease
  /** Stable ownership key retained by session cleanup after the lease is gone. */
  ownerId?: string
}

export function agentTabOwnerId(
  lease: RadiusAgentHostBrowserHarnessControlLease | undefined,
): string | null {
  if (!lease?.requestId || !lease.turnId || !lease.token) return null
  return `${lease.requestId}:${lease.turnId}:${lease.token}`
}

export type AgentTabsResponse =
  | {
      ok: true
      requestId: string
      tab?: AgentTabSnapshot | null
      tabs?: AgentTabSnapshot[]
    }
  | {
      ok: false
      requestId: string
      code?: AgentTabsErrorCode
      error: string
    }

export function agentTabsReplyChannel(requestId: string): string {
  return `${AGENT_TABS_REPLY_CHANNEL_PREFIX}:${requestId}`
}
