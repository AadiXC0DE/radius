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

// `figma_run` is REGISTERED (so it can be activated) but is NOT active by default. It is a
// skill-gated tool: it only enters the agent's active tool set once the agent has read the figma
// skill (the Track B editing tier shouldn't exist for the model on unrelated tasks). See
// before_agent_start in runtime-extension/index.ts. Map: skill marker -> tool to unlock.
export const SKILL_GATED_TOOL_NAMES = ['figma_run'] as const

export const BROWSER_HARNESS_DEFAULT_ACTIVE_TOOL_NAMES: readonly string[] = BROWSER_HARNESS_TOOL_NAMES.filter(
  (name) => !(SKILL_GATED_TOOL_NAMES as readonly string[]).includes(name),
)

export function isBrowserHarnessToolName(toolName: string): boolean {
  return (BROWSER_HARNESS_TOOL_NAMES as readonly string[]).includes(toolName)
}
