import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { READ_ONLY_BROWSER_HARNESS_METHODS } from '../operations/browser-harness-constants.ts'
import { browserHarnessOperations } from '../operations/index.ts'
import { assertBrowserHarnessControlLeaseActive } from './browser-harness-control-lease.ts'

export type BrowserHarnessRpcPayload = {
  method?: string
  params?: {
    input?: unknown
    context?: RadiusAgentHostBrowserHarnessContext
  }
}

class BrowserHarnessService {
  private readonly operations = browserHarnessOperations

  async handleRpc(payload: BrowserHarnessRpcPayload): Promise<unknown> {
    const context = payload.params?.context
    const input = payload.params?.input
    const method = payload.method ?? ''
    if (!READ_ONLY_BROWSER_HARNESS_METHODS.has(method)) {
      assertBrowserHarnessControlLeaseActive(context?.controlLease, method || 'browser_harness')
    }
    switch (payload.method) {
      case 'browser_active_target':
        return this.operations.activeTarget(context)
      case 'browser_observe':
        return this.operations.observeBrowser(context, input)
      case 'browser_state':
        return this.operations.getState(context)
      case 'browser_navigate':
        return this.operations.navigate(context, input)
      case 'browser_screenshot':
        return this.operations.screenshot(context, input)
      case 'browser_visible_dom':
        return this.operations.visibleDom(context, input)
      case 'browser_tabs':
        return this.operations.tabs(context)
      case 'browser_claim_tab':
        return this.operations.claimTab(context, input)
      case 'browser_click':
        return this.operations.click(context, input)
      case 'browser_double_click':
        return this.operations.doubleClick(context, input)
      case 'browser_copy':
        return this.operations.copy(context)
      case 'browser_paste':
        return this.operations.paste(context)
      case 'browser_move':
        return this.operations.move(context, input)
      case 'browser_drag':
        return this.operations.drag(context, input)
      case 'browser_type':
        return this.operations.typeText(context, input)
      case 'browser_keypress':
        return this.operations.keypress(context, input)
      case 'browser_scroll':
        return this.operations.scroll(context, input)
      case 'browser_clipboard_read':
        return this.operations.clipboardRead(context)
      case 'browser_clipboard_write':
        return this.operations.clipboardWrite(context, input)
      case 'browser_clipboard_read_text':
        return this.operations.clipboardReadText(context)
      case 'browser_clipboard_write_text':
        return this.operations.clipboardWriteText(context, input)
      case 'browser_dom_click':
        return this.operations.domClick(context, input)
      case 'browser_dom_double_click':
        return this.operations.domDoubleClick(context, input)
      case 'browser_dom_scroll':
        return this.operations.domScroll(context, input)
      case 'browser_dom_keypress':
        return this.operations.keypress(context, input)
      case 'browser_dom_type':
        return this.operations.typeText(context, input)
      case 'browser_wait':
        return this.operations.wait(context, input)
      case 'browser_run':
        return this.operations.runCode(context, input)
      case 'browser_save_skill':
        return this.operations.saveSkill(context, input)
      case 'figma_copy_svg':
        return this.operations.figmaCopySvg(context, input)
      default:
        throw new Error(`Unsupported browser harness method: ${payload.method ?? 'unknown'}`)
    }
  }

  async buildPromptHint(
    context: RadiusAgentHostBrowserHarnessContext | undefined,
    userIntentText?: string,
  ): Promise<string> {
    return this.operations.buildPromptHint(context, userIntentText)
  }
}

export const browserHarnessService = new BrowserHarnessService()

export function buildBrowserHarnessPromptHint(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  userIntentText?: string,
): Promise<string> {
  return browserHarnessService.buildPromptHint(context, userIntentText)
}
