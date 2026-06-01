import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { resolveTargetWebContents } from '../targets/browser-harness-targets.ts'

import { BROWSER_STATE_TIMEOUT_MS } from './browser-harness-constants.ts'
import { parseBrowserVisibleDomInput } from './browser-harness-inputs.ts'
import { withTimeout } from './browser-harness-utils.ts'

import { observe } from './shared.ts'

export async function visibleDom(
  context: SolAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { maxChars } = parseBrowserVisibleDomInput(input)
  const wc = resolveTargetWebContents(context)
  const observation = await withTimeout(
    observe(wc, context, maxChars),
    BROWSER_STATE_TIMEOUT_MS,
    'browser_visible_dom',
  )
  return {
    ok: true,
    ...observation.visibleDom,
    observation,
  }
}
