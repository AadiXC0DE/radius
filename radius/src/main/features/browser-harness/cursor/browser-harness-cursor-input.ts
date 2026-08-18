import type { WebContents } from 'electron'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import {
  moveBrowserHarnessCursor,
  type BrowserHarnessCursorMoveInput,
} from './browser-harness-cursor.ts'

export async function showCursorBeforeInput(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  wc: WebContents,
  input: BrowserHarnessCursorMoveInput,
): Promise<void> {
  await moveBrowserHarnessCursor(context?.controlLease, wc, {
    ...input,
    targetWebContentsId: wc.id,
  }).catch(() => undefined)
}
