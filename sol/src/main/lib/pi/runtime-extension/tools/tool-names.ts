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
  'done',
] as const

export type BrowserHarnessToolName = (typeof BROWSER_HARNESS_TOOL_NAMES)[number]

// Site-specific harness tools. These are registered like the rest of the harness
// surface but only *activated* (announced to the model) when the active tab is on
// the matching site — see the `before_agent_start` gate in `index.ts`. Keeping
// them out of `BROWSER_HARNESS_TOOL_NAMES` means they are never unconditionally
// active, while still counting as harness tools for plan/memory-mode gating.
export const FIGMA_BROWSER_TOOL_NAMES = ['figma_copy_svg'] as const

export type FigmaBrowserToolName = (typeof FIGMA_BROWSER_TOOL_NAMES)[number]

export function isFigmaBrowserToolName(toolName: string): boolean {
  return (FIGMA_BROWSER_TOOL_NAMES as readonly string[]).includes(toolName)
}

export function isBrowserHarnessToolName(toolName: string): boolean {
  return (
    (BROWSER_HARNESS_TOOL_NAMES as readonly string[]).includes(toolName) ||
    (FIGMA_BROWSER_TOOL_NAMES as readonly string[]).includes(toolName)
  )
}
