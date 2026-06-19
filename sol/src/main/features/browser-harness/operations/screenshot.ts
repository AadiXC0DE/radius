import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { browserSessions } from '../session/index.ts'

import { captureBrowserScreenshot } from './browser-harness-observe-ops.ts'

export async function screenshot(
  context: SolAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  return captureBrowserScreenshot(wc, context, input, 'browser_screenshot')
}
