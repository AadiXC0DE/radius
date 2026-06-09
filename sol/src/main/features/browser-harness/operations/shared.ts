import type { WebContents } from 'electron'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'
import {
  AGENT_TABS_ERROR_UNAVAILABLE,
  type AgentTabSnapshot,
  type AgentTabsResponse,
} from '@shared/tabs/agent-tabs'

import { agentTabsController } from '../agent-tabs/agent-tabs-controller.ts'
import { getBrowserPageSession } from '../page-session/browser-page-session.ts'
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

/**
 * Layout size forced onto agent-owned background tabs. A background Agent Tab
 * is never attached to a visible view, so without this its render widget lays
 * out at 0x0 — `Page.getLayoutMetrics` then reports `viewport {0,0}` and
 * screenshots have no surface to capture. Forcing device metrics gives the
 * offscreen page a real viewport (the same technique headless Chrome uses), so
 * observe/getViewport/screenshot work whether or not the tab is ever shown.
 */
const AGENT_TAB_VIEWPORT = { width: 1440, height: 900, deviceScaleFactor: 1 }

/**
 * Forces a real layout viewport on an offscreen agent tab via CDP. Best-effort:
 * a failure here must not break the open/navigate flow, so the override is
 * applied and any error swallowed. Safe to call repeatedly — CDP treats it as
 * idempotent and the override persists across same-target navigations.
 */
export async function ensureAgentTabViewport(wc: WebContents): Promise<void> {
  if (wc.isDestroyed()) return
  try {
    await getBrowserPageSession(wc).sendJson('Emulation.setDeviceMetricsOverride', {
      width: AGENT_TAB_VIEWPORT.width,
      height: AGENT_TAB_VIEWPORT.height,
      deviceScaleFactor: AGENT_TAB_VIEWPORT.deviceScaleFactor,
      mobile: false,
    })
  } catch {
    // Offscreen viewport override is an enhancement, not a precondition.
  }
}

/**
 * True for the `ERR_ABORTED (-3)` rejection Electron raises when a fresh
 * navigation cancels a WebContents' still-in-flight prior load (e.g. a newly
 * created Agent Tab's initial `browser-shell://chat/` newtab load). The new
 * navigation actually proceeds, so this is a false failure — but only when the
 * aborted URL differs from the target. A genuine failure to load the target URL
 * must still surface.
 */
function isSupersededNavigationAbort(error: unknown, targetUrl: string): boolean {
  if (!error || typeof error !== 'object') return false
  const typed = error as { errno?: number; code?: string; url?: string }
  if (typed.errno !== -3 && typed.code !== 'ERR_ABORTED') return false
  if (!typed.url) return true
  const normalize = (raw: string): string => {
    try {
      const parsed = new URL(raw)
      parsed.hash = ''
      return `${parsed.origin}${parsed.pathname}${parsed.search}`
    } catch {
      return raw
    }
  }
  return normalize(typed.url) !== normalize(targetUrl)
}

/**
 * Navigates an already-selected target to `url`, tolerating the spurious
 * ERR_ABORTED that fires when this navigation supersedes a prior in-flight load.
 * After tolerating the abort it waits for the real target load to settle.
 */
export async function loadUrlInTarget(
  wc: WebContents,
  url: string,
  timeoutMs: number,
  label: string,
): Promise<void> {
  try {
    await withTimeout(wc.loadURL(url), timeoutMs, label)
  } catch (error) {
    if (!isSupersededNavigationAbort(error, url)) throw error
    await getBrowserPageSession(wc).waitForLoadState('load', timeoutMs).catch(() => undefined)
  }
}

export async function openBackgroundAgentTabTarget(
  context: SolAgentHostBrowserHarnessContext | undefined,
  action: string,
  url?: string,
): Promise<{ tab: AgentTabSnapshot; wc: WebContents }> {
  const live = await agentTabsController.open(
    context,
    url ? { background: true, url } : { background: true },
  )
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
  await ensureAgentTabViewport(wc)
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
  // Open the Agent Tab directly at the target URL instead of opening the bare
  // newtab and re-navigating. The re-navigation aborts the tab's in-flight
  // newtab load, which Electron surfaces as a spurious ERR_ABORTED (-3)
  // rejection naming browser-shell://chat/ even though the real navigation
  // succeeds. Opening at the URL removes that race and never leaves the tab
  // stranded on the bare newtab for a later browser_run to drift onto.
  const { tab, wc } = await openBackgroundAgentTabTarget(context, 'browser_navigate', url)
  await getBrowserPageSession(wc).waitForLoadState('load', timeoutMs).catch(() => undefined)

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
