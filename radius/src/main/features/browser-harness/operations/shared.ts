import { BrowserWindow, type WebContents } from 'electron'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'
import {
  AGENT_TABS_ERROR_UNAVAILABLE,
  type AgentTabSnapshot,
  type AgentTabsResponse,
} from '@shared/tabs/agent-tabs'

import { isBrowserShellWindow } from '../../../lib/browser-shell-windows.ts'
import { getAllTrackedWebContents } from '../session/web-contents-tracker.ts'

import { BROWSER_INPUT_TIMEOUT_MS, BROWSER_VISIBLE_DOM_TEXT_LIMIT } from './browser-harness-constants.ts'
import { parseBrowserHarnessTargetId } from './browser-harness-inputs.ts'
import { withoutShellWindowContents } from './shell-window-filter.ts'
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
    targetId: tab.targetId,
    targetWebContentsId: tab.targetWebContentsId ?? null,
  }
  // One id per tab: the tab's WebContents id is its browser tab id.
  const webContentsId = Number(identity.browserTabId)
  const readyControl = tab.control?.status === 'ready' ? tab.control : null
  return {
    tabId: identity.tabId,
    browserTabId: identity.browserTabId,
    targetId: readyControl?.targetId ?? identity.targetId ?? tab.targetId,
    targetWebContentsId: readyControl?.targetWebContentsId ?? identity.targetWebContentsId ?? tab.targetWebContentsId ?? null,
    webContentsId: Number.isSafeInteger(webContentsId) && webContentsId > 0 ? webContentsId : 0,
    title: tab.title,
    url: tab.url,
    ...(tab.favicon ? { favicon: tab.favicon } : {}),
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

/**
 * WebContents ids of the app's own shell windows (the renderer that draws the
 * tab strip and chat). Matched by window identity, not URL: the renderer's
 * file:// path differs between dev, fleet and packaged builds.
 */
function shellWindowWebContentsIds(): Set<number> {
  const ids = new Set<number>()
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || !isBrowserShellWindow(window.id)) continue
    ids.add(window.webContents.id)
  }
  return ids
}

export function getTargetSnapshots(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
): BrowserHarnessTargetSnapshot[] {
  return snapshotBrowserHarnessTargets(
    withoutShellWindowContents(getAllTrackedWebContents(), shellWindowWebContentsIds()),
    context,
  )
}

export async function observe(
  wc: WebContents,
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  maxTextChars = BROWSER_VISIBLE_DOM_TEXT_LIMIT,
  options: { preserveAxBaseline?: boolean } = {},
): Promise<BrowserHarnessObservation> {
  return buildBrowserHarnessObservation(wc, context, { maxTextChars, preserveAxBaseline: options.preserveAxBaseline })
}

/**
 * Runs `action`, then returns the result alongside a target delta covering
 * any tabs that opened/closed/changed while it was executing. Used by
 * `tab.radiuswright.expectPopup`.
 */
export async function captureTargetDeltaAround(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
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
 * Wraps an action with the standard observation/snapshot-before-and-after
 * envelope used by every input dispatch operation. Returns the harness's
 * canonical response shape: `{ ok, ...base, tab, delta, targetDelta,
 * observation }`.
 */
export async function withActionObservation(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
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
