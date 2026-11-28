// What an agent outside Radius (Claude Code, Codex, Cursor in a terminal) sees
// through `radius mcp`: the same browser-use tools a Radius chat gets, with the
// same names, schemas and descriptions, plus one tool of its own for opening a
// tab. Nothing here changes what a Radius chat sees; the in-chat tool list,
// descriptions and operating manual stay byte-identical (eval scores depend on
// them). Pure: no Electron imports, so it is unit-tested directly.

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'
import { browserToolMcpDescription } from '@main/lib/browser-use/mcp-result.ts'
import type { JsonSchema, ToolDefinition } from '@main/lib/browser-use/types.ts'

export const OUTSIDE_BROWSER_LEASE_PROVIDER = 'outside-mcp'
export const OUTSIDE_BROWSER_SCOPE_ID = 'radius-mcp'
export const OUTSIDE_BROWSER_OPEN_TAB_TOOL = 'browser_open_tab'
export const OUTSIDE_BROWSER_DEFAULT_GROUP_TITLE = 'Agent tabs'

export type OutsideBrowserTool = {
  name: string
  description: string
  inputSchema: JsonSchema
}

export const OUTSIDE_BROWSER_OPEN_TAB_DEFINITION: OutsideBrowserTool = {
  name: OUTSIDE_BROWSER_OPEN_TAB_TOOL,
  description: [
    'Open a URL in a new background Radius tab and select it as the target of the other browser tools. Radius is the user\'s own browser, so the tab has their sign-ins, cookies and saved passwords.',
    'Tabs this session opens share one tab group (named by groupTitle on the first call). The tab never takes focus; the user keeps working where they are.',
    'Use this instead of the Radius CLI tab-opening steps the other tool descriptions mention: those apply inside Radius chats. browser_navigate and tab.goto(url) move the selected tab and never create one.',
    'Returns the new tab\'s id and the claim result; read the page next with browser_observe or browser_run.',
  ].join('\n'),
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Absolute URL to open.' },
      groupTitle: {
        type: 'string',
        description: `Short task title for this session's tab group, used only when the group is created (default "${OUTSIDE_BROWSER_DEFAULT_GROUP_TITLE}").`,
      },
    },
    required: ['url'],
    additionalProperties: false,
  },
}

/** The browser tools as MCP tools: shared definitions first, in their order, then browser_open_tab. */
export function outsideBrowserTools(definitions: readonly ToolDefinition[]): OutsideBrowserTool[] {
  return [
    OUTSIDE_BROWSER_OPEN_TAB_DEFINITION,
    ...definitions.map((definition) => ({
      name: definition.name,
      description: browserToolMcpDescription(definition),
      inputSchema: definition.parameters,
    })),
  ]
}

/**
 * The context a browser tool call carries for an outside session: an identity
 * of its own (so its tabs, workbench state and saved helpers never mix with a
 * Radius chat's) and no current or attached tab, so it starts in tabs it opens
 * and touches the user's tabs only by claiming one.
 */
export function outsideBrowserContext(input: {
  sessionId: string
  controlLease: RadiusAgentHostBrowserHarnessContext['controlLease']
}): RadiusAgentHostBrowserHarnessContext {
  return {
    identity: {
      browserTabId: 0,
      conversationId: `outside-${input.sessionId}`,
      sessionId: `outside-${input.sessionId}`,
      scopeId: OUTSIDE_BROWSER_SCOPE_ID,
      persistenceRootPath: '',
    },
    visibleBrowserTabs: [],
    openBrowserTabs: [],
    browserUrl: 'about:blank',
    controlLease: input.controlLease,
  }
}

const OUTSIDE_MANUAL_PREFACE = `# Radius browser (from outside Radius)

You are driving the user's Radius browser from outside the app, through the \`radius\` MCP server. Radius is their everyday browser: its tabs carry their real sign-ins, cookies and saved passwords. Use it for work on sites the user is signed in to; for public pages your own fetch or search tools are fine.

## Tabs
- Work in tabs of your own. Open one with browser_open_tab({ url, groupTitle }): it opens in the background, inside this session's tab group, and becomes the target of the other tools. Open further tabs the same way.
- Use one of the user's existing tabs only when they ask you to: list them with browser_tabs, then browser_claim_tab. A site name alone is not a request to take over their tab.
- browser_navigate and tab.goto(url) move the selected tab; they never create one.
- Never bring a tab or window to the front. When a page needs the user (a sign-in you cannot complete, a 2FA code, a passkey, a device approval), stop and tell them the tab's title so they can finish it in Radius, then continue.
- Your tabs stay open when you finish. They are released when this MCP session ends.
- The tool descriptions mention the Radius CLI tab-opening policy, RADIUS_TAB_ID, the chat page and turns: those belong to Radius's own chats. Here, browser_open_tab replaces them.
- web_search and done are not tools here; use your own.

## Acting for the user
- Only send, post, buy, pay, delete or change account settings when the user asked for that.
- Report what you did and what you found in plain words.

The operating manual Radius's own agents use follows. Where it disagrees with the rules above, the rules above win.
`

const DROPPED_SECTIONS = new Set([
  'Browser Harness',
  'Available Tools',
  'Sharing progress updates',
  'Tabs And Targets',
])

const DROPPED_LINE_PREFIXES = [
  '- Call done when',
  '- End every final answer with a **Constraint audit**',
]

/**
 * The manual for an outside agent, built from the one Radius ships: the
 * sections that describe Radius's own chats (its tool list, chat progress
 * updates, tab opening through the CLI) and the benchmark answer format are
 * dropped, and the preface above says how tabs work from outside. The shipped
 * file itself is never changed.
 */
export function outsideBrowserManual(shippedManualBody: string): string {
  const kept: string[] = []
  let dropping = false
  for (const line of shippedManualBody.split('\n')) {
    const heading = /^#{2,3}\s+(.+?)\s*$/.exec(line)
    if (heading) dropping = DROPPED_SECTIONS.has(heading[1])
    if (dropping) continue
    if (DROPPED_LINE_PREFIXES.some((prefix) => line.startsWith(prefix))) continue
    kept.push(line)
  }
  const body = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return `${OUTSIDE_MANUAL_PREFACE}\n${body}\n`
}
