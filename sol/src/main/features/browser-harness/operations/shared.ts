import type { WebContents } from 'electron'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'
import {
  AGENT_TABS_ERROR_UNAVAILABLE,
  type AgentTabSnapshot,
  type AgentTabsResponse,
} from '@shared/tabs/agent-tabs'

import { agentTabsController } from '../agent-tabs/agent-tabs-controller.ts'
import {
  getAllTrackedWebContents,
  rememberClaimedTargetWebContents,
  rememberResolvedTargetWebContents,
} from '../targets/browser-harness-targets.ts'

import { BROWSER_INPUT_TIMEOUT_MS, BROWSER_VISIBLE_DOM_TEXT_LIMIT } from './browser-harness-constants.ts'
import { parseBrowserHarnessTargetId } from './browser-harness-inputs.ts'
import {
  buildBrowserHarnessObservation,
  diffBrowserHarnessTargets,
  normalizeBrowserHarnessTab,
  snapshotBrowserHarnessTargets,
  summarizeBrowserHarnessActionDelta,
  type BrowserHarnessObservation,
  type BrowserHarnessTargetSnapshot,
} from './browser-harness-observation.ts'
import { sleep, withTimeout } from './browser-harness-utils.ts'

type AgentTabsFailure = Extract<AgentTabsResponse, { ok: false }>

/**
 * Detects the specific Agent Tabs error that signals "no active browser
 * harness turn" so callers can fall through to local context heuristics.
 */
export function agentTabsUnavailable(response: AgentTabsFailure): boolean {
  return response.code === AGENT_TABS_ERROR_UNAVAILABLE ||
    (!response.code && /requires an active browser harness turn/i.test(response.error))
}

export function normalizeAgentTabSnapshot(tab: AgentTabSnapshot) {
  const identity = tab.identity ?? {
    tabId: tab.tabId,
    browserTabId: tab.browserTabId,
    browserWindowId: tab.browserWindowId ?? null,
    rendererWebContentsId: tab.webContentsId,
    targetId: tab.targetId,
    targetWebContentsId: tab.targetWebContentsId ?? null,
  }
  const readyControl = tab.control?.status === 'ready' ? tab.control : null
  return {
    tabId: identity.tabId,
    browserTabId: identity.browserTabId,
    targetId: readyControl?.targetId ?? identity.targetId ?? tab.targetId,
    targetWebContentsId: readyControl?.targetWebContentsId ?? identity.targetWebContentsId ?? tab.targetWebContentsId ?? null,
    webContentsId: identity.rendererWebContentsId ?? tab.webContentsId,
    title: tab.title,
    url: tab.url,
    current: tab.active,
    active: tab.active,
    agentSelected: tab.agentSelected === true,
    ownership: tab.ownership,
    groupId: tab.groupId,
  }
}

export function agentTabTargetWebContentsId(tab: AgentTabSnapshot | null | undefined): number | null {
  if (tab?.control?.status === 'ready') return tab.control.targetWebContentsId
  const identityId = Number(tab?.identity?.targetWebContentsId)
  if (Number.isSafeInteger(identityId) && identityId > 0) return identityId
  const identityTarget = tab?.identity?.targetId
  const identityParsed = identityTarget ? parseBrowserHarnessTargetId(identityTarget) : null
  if (identityParsed !== null) return identityParsed
  const explicitId = Number(tab?.targetWebContentsId)
  if (Number.isSafeInteger(explicitId) && explicitId > 0) return explicitId
  return tab?.targetId ? parseBrowserHarnessTargetId(tab.targetId) : null
}

export function getTargetSnapshots(
  context: SolAgentHostBrowserHarnessContext | undefined,
): BrowserHarnessTargetSnapshot[] {
  return snapshotBrowserHarnessTargets(getAllTrackedWebContents(), context)
}

export async function observe(
  wc: WebContents,
  context: SolAgentHostBrowserHarnessContext | undefined,
  maxTextChars = BROWSER_VISIBLE_DOM_TEXT_LIMIT,
): Promise<BrowserHarnessObservation> {
  return buildBrowserHarnessObservation(wc, context, { maxTextChars })
}

/**
 * Runs `action`, then returns the result alongside a target delta covering
 * any tabs that opened/closed/changed while it was executing. Used by
 * `tab.solwright.expectPopup`.
 */
export async function captureTargetDeltaAround(
  context: SolAgentHostBrowserHarnessContext | undefined,
  action: () => unknown | Promise<unknown>,
): Promise<Record<string, unknown>> {
  const beforeTargets = getTargetSnapshots(context)
  const result = await action()
  await sleep(150)
  const afterTargets = getTargetSnapshots(context)
  return {
    ok: true,
    result,
    targetDelta: diffBrowserHarnessTargets(beforeTargets, afterTargets),
  }
}

/**
 * Looks up the live WebContents associated with an Agent Tab snapshot. Throws
 * with the calling action's label so the user-visible error names the
 * triggering operation.
 */
export function resolveAgentTabTarget(tab: AgentTabSnapshot, action: string): WebContents {
  const webContentsId = agentTabTargetWebContentsId(tab)
  if (webContentsId === null) {
    throw new Error(`${action} opened an Agent Tab but could not resolve its browser harness target.`)
  }

  const resolved = getAllTrackedWebContents().find((candidate) => (
    candidate.id === webContentsId && !candidate.isDestroyed()
  ))
  if (!resolved) {
    throw new Error(`${action} opened an Agent Tab but could not resolve its WebContents target.`)
  }
  return resolved
}

export async function openBackgroundAgentTabTarget(
  context: SolAgentHostBrowserHarnessContext | undefined,
  action: string,
): Promise<{ tab: AgentTabSnapshot; wc: WebContents }> {
  const live = await agentTabsController.open(context, { background: true })
  if (!live.ok) {
    if (agentTabsUnavailable(live)) {
      throw new Error(`${action} cannot target the fullscreen chat page and could not open a background Agent Tab without an active browser harness turn.`)
    }
    throw new Error(`${action} could not open a background Agent Tab: ${live.error}`)
  }
  if (!live.tab) {
    throw new Error(`${action} opened a background Agent Tab but did not receive a tab snapshot.`)
  }

  const wc = resolveAgentTabTarget(live.tab, action)
  rememberClaimedTargetWebContents(context, wc.id)
  rememberResolvedTargetWebContents(context, wc.id)
  return { tab: live.tab, wc }
}

export function normalizedOpenedAgentTab(tab: AgentTabSnapshot, wc: WebContents) {
  return {
    ...normalizeAgentTabSnapshot(tab),
    targetId: `wc:${wc.id}`,
    targetWebContentsId: wc.id,
    title: wc.getTitle(),
    url: wc.getURL(),
    agentSelected: true,
  }
}

/**
 * Fallback path for `browser_navigate` when the current context's target is
 * the chat page: opens a background Agent Tab and navigates that instead.
 */
export async function navigateInBackgroundAgentTab(
  context: SolAgentHostBrowserHarnessContext | undefined,
  url: string,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  const { tab, wc } = await openBackgroundAgentTabTarget(context, 'browser_navigate')
  await withTimeout(wc.loadURL(url), timeoutMs, 'browser_navigate')

  const observation = await observe(wc, context)
  return {
    ok: true,
    tab: normalizeBrowserHarnessTab(context, wc),
    opened: normalizedOpenedAgentTab(tab, wc),
    background: true,
    observation,
  }
}

/**
 * Wraps an action with the standard observation/snapshot-before-and-after
 * envelope used by every input dispatch operation. Returns the harness's
 * canonical response shape: `{ ok, ...base, tab, delta, targetDelta,
 * observation }`.
 */
export async function withActionObservation(
  context: SolAgentHostBrowserHarnessContext | undefined,
  wc: WebContents,
  label: string,
  base: Record<string, unknown>,
  action: () => unknown | Promise<unknown>,
): Promise<Record<string, unknown>> {
  const [before, beforeTargets] = await Promise.all([
    observe(wc, context),
    Promise.resolve(getTargetSnapshots(context)),
  ])
  await withTimeout(Promise.resolve(action()), BROWSER_INPUT_TIMEOUT_MS, label)
  await sleep(120)
  const [after, afterTargets] = await Promise.all([
    observe(wc, context),
    Promise.resolve(getTargetSnapshots(context)),
  ])
  const targetDelta = diffBrowserHarnessTargets(beforeTargets, afterTargets)
  const delta = summarizeBrowserHarnessActionDelta(before, after, targetDelta)
  return {
    ok: true,
    ...base,
    tab: normalizeBrowserHarnessTab(context, wc),
    delta,
    targetDelta,
    observation: after,
  }
}
