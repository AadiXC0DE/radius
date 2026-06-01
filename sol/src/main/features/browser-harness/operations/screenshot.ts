import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { resolveTargetWebContents } from '../targets/browser-harness-targets.ts'

import { captureBrowserScreenshot } from './browser-harness-observe-ops.ts'

export async function screenshot(
  context: SolAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const wc = resolveTargetWebContents(context)
  return captureBrowserScreenshot(wc, context, input, 'browser_screenshot')
}
