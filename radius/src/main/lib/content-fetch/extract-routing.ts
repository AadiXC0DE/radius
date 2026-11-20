/**
 * Picks the window that can answer a page-read request.
 *
 * A tab's handle lives in the shell renderer of the window that shows the
 * tab, and main does not know which window that is. The request goes to each
 * shell in turn, focused window first, until one has the tab.
 */

import type { ExtractRequest, ExtractResponse } from '../../../shared/content-fetch/tab-attachment-contracts.ts'

/** The reply a shell gives for a tab it has no handle for. */
const TAB_NOT_IN_WINDOW_CODE = 'tabClosedDuringFetch'

export async function requestFromOwningWindow<Shell>(
  shells: readonly Shell[],
  request: ExtractRequest,
  send: (shell: Shell, request: ExtractRequest) => Promise<ExtractResponse>,
): Promise<ExtractResponse> {
  let last: ExtractResponse = {
    ok: false,
    requestId: request.requestId,
    tabId: request.tabId,
    code: TAB_NOT_IN_WINDOW_CODE,
    message: 'No renderer WebContents available to dispatch extract request',
  }
  for (const shell of shells) {
    last = await send(shell, request)
    if (last.ok || last.code !== TAB_NOT_IN_WINDOW_CODE) return last
  }
  return last
}
