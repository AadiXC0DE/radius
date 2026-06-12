// Tool names known to the Pi runtime extension. Active tool selection is driven from these
// arrays; behavior wiring (RPC dispatch, plan-mode gating) keys off the harness names.

export const PLAN_MODE_TOOLS = ['read', 'bash', 'grep', 'find', 'ls', 'questionnaire']
export const NORMAL_MODE_TOOLS = ['read', 'bash', 'edit', 'write']

export const HOSTED_WEB_SEARCH_TOOL_NAMES = ['web_search']

// The harness exposes a much larger surface inside the runtime (browser_click, browser_type,
// etc. — see `browser-tools.ts`), but only this short list is announced to Pi at runtime.
// The longer surface is reachable via `browser_run` plus the documented helpers.
export const BROWSER_HARNESS_TOOL_NAMES = [
  'browser_observe',
  'browser_navigate',
  'browser_tabs',
  'browser_claim_tab',
  'browser_run',
  'browser_save_skill',
  'figma_run',
  'done',
] as const

export type BrowserHarnessToolName = (typeof BROWSER_HARNESS_TOOL_NAMES)[number]

export function isBrowserHarnessToolName(toolName: string): boolean {
  return (BROWSER_HARNESS_TOOL_NAMES as readonly string[]).includes(toolName)
}
