import type { WebContents } from 'electron'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'
import { hasBrowserCursorActivityScope } from './activity-scope.ts'

import {
  moveBrowserHarnessCursor,
  type BrowserHarnessCursorMoveInput,
} from './browser-harness-cursor.ts'

export async function showCursorBeforeInput(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  wc: WebContents,
  input: BrowserHarnessCursorMoveInput,
): Promise<void> {
  // The live scope observes the actual scaled input, including locators.
  if (hasBrowserCursorActivityScope()) return
  void moveBrowserHarnessCursor(context?.controlLease, wc, {
    ...input,
    targetWebContentsId: wc.id,
  }).catch(() => undefined)
}
