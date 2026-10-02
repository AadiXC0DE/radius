import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { browserSessions } from '../session/index.ts'

import { BROWSER_STATE_TIMEOUT_MS } from './browser-harness-constants.ts'
import { parseBrowserObserveInput } from './browser-harness-inputs.ts'
import {
  normalizeBrowserHarnessTab,
  type BrowserHarnessObservation,
} from './browser-harness-observation.ts'
import { captureBrowserScreenshot } from './browser-harness-observe-ops.ts'
import { statePart, withTimeout } from './browser-harness-utils.ts'

import { observe } from './shared.ts'

/**
 * Backing implementation for the `browser_observe` tool. When the caller asks
 * for a screenshot we capture it first because the screenshot path bundles a
 * fresh observation; otherwise we just observe.
 */
export async function observeBrowser(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const parsed = parseBrowserObserveInput(input)
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc

  if (parsed.screenshot) {
    const screenshotResult = await statePart(
      'browser_observe screenshot',
      captureBrowserScreenshot(wc, context, parsed.screenshotInput, 'browser_observe screenshot', { preserveAxBaseline: parsed.preserveAxBaseline }),
    )
    if ('error' in screenshotResult) {
      const observation = await statePart('browser_observe observation', observe(wc, context, parsed.maxChars, { preserveAxBaseline: parsed.preserveAxBaseline }))
      return {
        ok: false,
        tab: normalizeBrowserHarnessTab(context, wc),
        observation,
        dom: observation && typeof observation === 'object' && 'dom' in observation ? observation.dom : null,
        ...(parsed.visibleDom && observation && typeof observation === 'object' && 'visibleDom' in observation
          ? { visibleDom: observation.visibleDom }
          : {}),
        screenshot: screenshotResult,
      }
    }

    const observation = screenshotResult.observation as BrowserHarnessObservation | undefined
    return {
      ok: true,
      tab: screenshotResult.tab,
      observation,
      dom: observation?.dom ?? null,
      ...(parsed.visibleDom ? { visibleDom: observation?.visibleDom ?? null } : {}),
      screenshot: screenshotResult.screenshot ?? {
        width: screenshotResult.width,
        height: screenshotResult.height,
        deviceScaleFactor: screenshotResult.deviceScaleFactor,
        mimeType: screenshotResult.mimeType,
        dataBytes: screenshotResult.dataBytes,
      },
      image: screenshotResult.image,
    }
  }

  const observation = await withTimeout(
    observe(wc, context, parsed.maxChars, { preserveAxBaseline: parsed.preserveAxBaseline }),
    BROWSER_STATE_TIMEOUT_MS,
    'browser_observe',
  )
  return {
    ok: true,
    tab: normalizeBrowserHarnessTab(context, wc),
    observation,
    dom: observation.dom,
    ...(parsed.visibleDom ? { visibleDom: observation.visibleDom } : {}),
  }
}

export async function getState(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
): Promise<Record<string, unknown>> {
  return observeBrowser(context, { screenshot: true })
}
