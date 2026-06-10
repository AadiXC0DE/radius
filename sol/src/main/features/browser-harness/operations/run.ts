import { app } from 'electron'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { agentTabsController } from '../agent-tabs/agent-tabs-controller.ts'
import { showCursorBeforeInput } from '../cursor/browser-harness-cursor-input.ts'
import { browserSessions } from '../session/index.ts'
import {
  runBrowserHarnessCode,
  type BrowserRunActionTraceMode,
} from '../user-runtime/index.ts'
import {
  getBrowserHarnessWorkspaceRoot,
  loadBrowserHarnessHelperModules,
} from '../workspace/workspace.ts'

import { parseBrowserRunInput } from './browser-harness-inputs.ts'
import {
  diffBrowserHarnessTargets,
  normalizeBrowserHarnessTab,
} from './browser-harness-observation.ts'
import {
  captureBrowserScreenshot,
  getDomSummary,
  getVisibleDom,
} from './browser-harness-observe-ops.ts'

import {
  captureTargetDeltaAround,
  getTargetSnapshots,
  normalizedOpenedPage,
  observe,
} from './shared.ts'

function resolveBrowserRunActionTraceMode(): BrowserRunActionTraceMode {
  const explicit = process.env.INSPECTOR_BROWSER_RUN_ACTION_TRACE
  if (explicit === 'off' || explicit === 'metadata' || explicit === 'evidence') return explicit
  return process.env.INSPECTOR_AGENT_HARNESS === '1' ? 'evidence' : 'off'
}

/**
 * Backing implementation for the `browser_run` tool. Builds the per-call
 * runtime options, runs the user code, then returns the result alongside a
 * target delta covering tabs that opened/closed during the call.
 */
export async function runCode(
  context: SolAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { code, timeoutMs } = parseBrowserRunInput(input)
  const beforeTargets = getTargetSnapshots(context)
  const { page, created } = await browserSessions.for(context).ensureActivePageWithInfo(context)
  const wc = page.wc
  const workspaceRoot = getBrowserHarnessWorkspaceRoot(app.getPath('userData'), context)
  const helpers = await loadBrowserHarnessHelperModules(workspaceRoot)
  const result = await runBrowserHarnessCode({
    code,
    timeoutMs,
    wc,
    gotoUrl: (gotoTarget, gotoTimeoutMs, label) => page.goto(gotoTarget, { timeoutMs: gotoTimeoutMs, label }),
    context,
    helpers,
    getDomSummary: () => getDomSummary(wc),
    getVisibleDom: (maxChars) => getVisibleDom(wc, maxChars),
    getObservation: () => observe(wc, context),
    captureScreenshot: (screenshotInput, label) => captureBrowserScreenshot(wc, context, screenshotInput, label),
    captureTargetDelta: (action) => captureTargetDeltaAround(context, action),
    actionTraceMode: resolveBrowserRunActionTraceMode(),
    agentTabs: {
      open: (agentTabInput) => agentTabsController.open(context, agentTabInput),
      claim: (agentTabInput) => agentTabsController.claim(context, agentTabInput),
      release: (agentTabInput) => agentTabsController.release(context, agentTabInput),
      focus: (agentTabInput) => agentTabsController.focus(context, agentTabInput),
      list: () => agentTabsController.list(context),
    },
    cursor: {
      move: (cursorInput) => showCursorBeforeInput(context, wc, cursorInput),
    },
  })
  const afterTargets = getTargetSnapshots(context)
  return {
    ...result,
    tab: normalizeBrowserHarnessTab(context, wc),
    targetDelta: diffBrowserHarnessTargets(beforeTargets, afterTargets),
    ...(created ? { opened: normalizedOpenedPage(page), background: true } : {}),
  }
}
