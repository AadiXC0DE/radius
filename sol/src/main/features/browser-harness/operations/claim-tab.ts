import type { WebContents } from 'electron'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { agentTabsController } from '../agent-tabs/agent-tabs-controller.ts'
import {
  getAllTrackedWebContents,
  rememberClaimedTargetWebContents,
  rememberResolvedTargetWebContents,
} from '../targets/browser-harness-targets.ts'
import {
  findBrowserHarnessTargetCandidate,
  isBrowserHarnessDisallowedTargetUrl,
  type BrowserHarnessTargetCandidate,
} from '../targets/target-resolver.ts'

import {
  parseBrowserClaimTabInput,
  parseBrowserHarnessTargetId,
} from './browser-harness-inputs.ts'
import { normalizeBrowserHarnessTab } from './browser-harness-observation.ts'

import {
  agentTabTargetWebContentsId,
  agentTabsUnavailable,
  normalizeAgentTabSnapshot,
  observe,
} from './shared.ts'

/**
 * Backing implementation for the `browser_claim_tab` tool. Tries three
 * resolution paths in order: Agent Tabs claim -> targetId lookup against
 * tracked WebContents -> tabId/URL lookup in the current context. The
 * requested target must be a non-chat browser tab, but the current chat page
 * is allowed as the starting context.
 */
export async function claimTab(
  context: SolAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { tabId, browserTabId, targetId, url } = parseBrowserClaimTabInput(input)
  const live = await agentTabsController.claim(context, { tabId, browserTabId, targetId, url })
  if (live.ok && live.tab) {
    const webContentsId = agentTabTargetWebContentsId(live.tab)
    if (webContentsId === null) {
      throw new Error('browser_claim_tab could not resolve a browser harness target for the requested Agent Tab.')
    }
    const resolved = getAllTrackedWebContents().find((candidate) => candidate.id === webContentsId && !candidate.isDestroyed())
    if (!resolved) {
      throw new Error('browser_claim_tab resolved an Agent Tab target that is no longer available.')
    }
    rememberClaimedTargetWebContents(context, resolved.id)
    rememberResolvedTargetWebContents(context, resolved.id)
    const target = normalizeBrowserHarnessTab(context, resolved)
    return {
      ok: true,
      claimed: normalizeAgentTabSnapshot(live.tab),
      target,
      observation: await observe(resolved, context),
    }
  }
  if (!live.ok) {
    if (!agentTabsUnavailable(live)) throw new Error(live.error)
  }

  const candidates = getAllTrackedWebContents() as unknown as BrowserHarnessTargetCandidate[]
  if (targetId) {
    const webContentsId = parseBrowserHarnessTargetId(targetId)
    if (webContentsId === null) {
      throw new Error('browser_claim_tab targetId must be a target id such as wc:123.')
    }
    const resolved = (candidates as unknown as WebContents[]).find((candidate) => candidate.id === webContentsId && !candidate.isDestroyed())
    if (!resolved) {
      throw new Error('browser_claim_tab could not find a matching targetId.')
    }
    if (isBrowserHarnessDisallowedTargetUrl(resolved.getURL())) {
      throw new Error('browser_claim_tab cannot claim the chat page target.')
    }
    rememberClaimedTargetWebContents(context, resolved.id)
    rememberResolvedTargetWebContents(context, resolved.id)
    const target = normalizeBrowserHarnessTab(context, resolved)
    return {
      ok: true,
      claimed: {
        targetId: target.targetId,
        webContentsId: target.webContentsId,
        browserTabId: target.browserTabId,
        title: target.title,
        url: target.url,
      },
      target,
      observation: await observe(resolved, context),
    }
  }
  if (!context) {
    throw new Error('browser_claim_tab requires an active browser context.')
  }

  const openTabs = context.openBrowserTabs ?? []
  const requested = openTabs.find((tab) => (
    (tabId && String(tab.tabId) === tabId) ||
    (browserTabId && String(tab.tabId) === browserTabId) ||
    (url && typeof tab.url === 'string' && tab.url === url)
  ))
  if (!requested) {
    throw new Error('browser_claim_tab could not find a matching tab in the current Sol context.')
  }
  if (isBrowserHarnessDisallowedTargetUrl(requested.url)) {
    throw new Error('browser_claim_tab cannot claim the chat page target.')
  }

  const claimContext: SolAgentHostBrowserHarnessContext = {
    ...(context ?? {}),
    currentBrowserTab: requested,
    browserUrl: requested.url ?? context?.browserUrl,
  }
  const resolved = findBrowserHarnessTargetCandidate(claimContext, candidates, {
    requireCurrentTabUrlMatch: true,
  })
  if (!resolved) {
    throw new Error('browser_claim_tab found the tab context but could not resolve a live target matching that tab URL. Run browser_tabs to refresh available targets or claim by targetId from a current observation.')
  }
  rememberClaimedTargetWebContents(context, resolved.id)
  rememberClaimedTargetWebContents(claimContext, resolved.id)
  rememberResolvedTargetWebContents(context, resolved.id)
  const wc = resolved as unknown as WebContents
  const target = normalizeBrowserHarnessTab(claimContext, wc)
  return {
    ok: true,
    claimed: {
      tabId: requested.tabId,
      browserTabId: target.browserTabId,
      targetId: target.targetId,
      webContentsId: target.webContentsId,
      title: target.title,
      url: target.url,
    },
    target,
    observation: await observe(wc, claimContext),
  }
}
