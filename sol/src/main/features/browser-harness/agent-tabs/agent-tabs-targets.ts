import type { WebContents } from 'electron'

import type {
  AgentTabsCommandPayload,
  AgentTabsResponse,
} from '@shared/tabs/agent-tabs'

import {
  browserTabRegistry,
  type BrowserTabControlResolution,
  type BrowserTabTargetSnapshot,
} from './browser-tab-registry.ts'

export type AgentTabsTargetSnapshot = BrowserTabTargetSnapshot

export function snapshotAgentTabsTargets(candidates: readonly WebContents[]): AgentTabsTargetSnapshot {
  return browserTabRegistry.snapshot(candidates)
}

export function resolveAgentTabsControlTarget(options: {
  payload: AgentTabsCommandPayload
  response: AgentTabsResponse
  before: AgentTabsTargetSnapshot
  after: readonly WebContents[]
}): WebContents | null {
  const { payload, response, before, after } = options
  if (!response.ok) return null
  const resolution = browserTabRegistry.resolve({
    payload,
    tab: response.tab,
    before,
    candidates: after,
  })
  return resolution.status === 'ready' ? resolution.target : null
}

export function attachAgentTabsListControlTargets(
  response: AgentTabsResponse,
  candidates: readonly WebContents[],
  agentSelectedWebContentsId: number | null,
): AgentTabsResponse {
  return browserTabRegistry.annotateList(response, candidates, agentSelectedWebContentsId)
}

function resolutionFromTarget(target: WebContents | null): BrowserTabControlResolution {
  if (target) {
    return {
      status: 'ready',
      target,
      control: {
        status: 'ready',
        targetId: `wc:${target.id}`,
        targetWebContentsId: target.id,
      },
    }
  }
  return {
    status: 'unresolved',
    reason: 'No browser harness target resolved for this Agent Tab.',
  }
}

export function attachAgentTabsControlTarget(
  response: AgentTabsResponse,
  target: WebContents | null,
  options: { agentSelected: boolean },
): AgentTabsResponse {
  return browserTabRegistry.annotateResponse(response, resolutionFromTarget(target), {
    agentSelected: options.agentSelected,
  })
}
