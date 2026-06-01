import type { WebContents } from 'electron'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { resolveTargetWebContents } from '../targets/browser-harness-targets.ts'
import {
  browserHarnessTargetUrl,
  isBrowserHarnessDisallowedTargetUrl,
} from '../targets/target-resolver.ts'

import { parseBrowserNavigateInput } from './browser-harness-inputs.ts'
import { normalizeBrowserHarnessTab } from './browser-harness-observation.ts'
import { withTimeout } from './browser-harness-utils.ts'

import { navigateInBackgroundAgentTab, observe } from './shared.ts'

/**
 * Backing implementation for the `browser_navigate` tool. Falls back to
 * opening a background Agent Tab when the current harness target is the
 * disallowed chat page.
 */
export async function navigate(
  context: SolAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { url, timeoutMs } = parseBrowserNavigateInput(input)
  let wc: WebContents
  try {
    wc = resolveTargetWebContents(context)
  } catch (error) {
    if (!isBrowserHarnessDisallowedTargetUrl(browserHarnessTargetUrl(context))) {
      throw error
    }
    return navigateInBackgroundAgentTab(context, url, timeoutMs)
  }

  await withTimeout(wc.loadURL(url), timeoutMs, 'browser_navigate')

  const observation = await observe(wc, context)
  return {
    ok: true,
    tab: normalizeBrowserHarnessTab(context, wc),
    observation,
  }
}
