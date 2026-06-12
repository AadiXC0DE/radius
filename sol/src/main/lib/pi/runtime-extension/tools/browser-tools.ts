import { getBrowserHarnessDisplayName } from '@inspector/chat-core/agent/browser-harness'
import { browserHarnessToolResult } from '../browser-harness/redaction.ts'
import { executeBrowserHarnessRpcTool } from '../browser-harness/rpc-client.ts'
import {
  BrowserClaimTabParams,
  BrowserNavigateParams,
  BrowserObserveParams,
  BrowserRunParams,
  BrowserSaveSkillParams,
  BrowserTabsParams,
  DoneParams,
  FigmaRunParams,
} from './parameter-schemas.ts'
import {
  prepareBrowserClaimTabArguments,
  prepareBrowserNavigateArguments,
  prepareBrowserObserveArguments,
  prepareBrowserRunArguments,
  prepareBrowserSaveSkillArguments,
  prepareFigmaRunArguments,
  sanitizeObjectInput,
} from './prepare-arguments.ts'
import type { ToolDefinition } from '../types.ts'

// Tool identity sans label: the display label is the single source of truth in
// chat-core TOOL_METADATA and is injected below via getBrowserHarnessDisplayName.
const BROWSER_HARNESS_TOOL_DEFINITIONS_RAW: Omit<ToolDefinition, 'label'>[] = [
  {
    name: 'browser_observe',
    description:
      'Observe the active Sol browser tab: normalized tab identity, URL/title, controls, focus, dialogs/popovers/toasts, bounded text, optional screenshot image, and optional visible DOM. Input values and hidden values are never returned.',
    promptSnippet:
      'browser_observe: observe the active Sol browser tab; optionally pass { visibleDom: true } when node ids or bounding boxes are needed.',
    promptGuidelines: [
      'Use browser_observe when you need a fresh semantic/pixel state snapshot; most inspection and action loops should use browser_run with tab.observe(), tab.screenshot(), or tab.visibleDom().',
      'Pass visibleDom: true only when you need node ids or viewport CSS-pixel boxes.',
      'Do not copy or paste raw screenshot image data; use the rendered image and metadata.',
    ],
    parameters: BrowserObserveParams,
    prepareArguments: prepareBrowserObserveArguments,
    execute: async (_toolCallId, params) => executeBrowserHarnessRpcTool('browser_observe', params),
  },
  {
    name: 'browser_navigate',
    description:
      'Navigate the agent-selected Sol browser target to an absolute URL, selecting a persistent agent browser target. When starting from the full-screen chat page, this opens and selects a background Agent Tab while keeping the chat full-screen; that target stays selected for later turns.',
    promptSnippet:
      'browser_navigate: navigate the agent-selected Sol browser target to a URL; from full-screen chat it opens a background Agent Tab and keeps the chat full-screen. The selected target persists across turns.',
    promptGuidelines: [
      'Use browser_navigate for page navigation instead of calling CDP Page.navigate from browser_run.',
      'After browser_navigate completes, go directly to browser_run for page audits, route crawls, form summaries, or button inventories; reserve browser_observe for a quick sanity check.',
      'The target selected by browser_navigate persists across turns: in a later turn, run browser_run on it directly without re-navigating or calling browser_tabs/browser_claim_tab to re-select it.',
    ],
    parameters: BrowserNavigateParams,
    prepareArguments: prepareBrowserNavigateArguments,
    execute: async (_toolCallId, params) => executeBrowserHarnessRpcTool('browser_navigate', params),
  },
  {
    name: 'browser_tabs',
    description: 'List the current and open Sol browser tabs available in the current browser context.',
    promptSnippet: 'browser_tabs: list current/open Sol browser tabs; use browser_claim_tab to claim an allowed existing tab.',
    parameters: BrowserTabsParams,
    prepareArguments: () => ({}),
    execute: async () => executeBrowserHarnessRpcTool('browser_tabs', {}),
  },
  {
    name: 'browser_claim_tab',
    description:
      'Select an allowed existing Sol browser tab from browser_tabs, or a harness target from targetDelta.opened, as the agent-controlled browser target without focusing the UI tab.',
    promptSnippet:
      'browser_claim_tab: select an allowed existing Sol browser tab by tabId/browserTabId, targetId, or exact URL for agent control; it does not focus the user-visible tab and cannot claim the chat page.',
    promptGuidelines: [
      'Use browserTabId for user-visible Sol tabs; use targetId/targetWebContentsId only as verified harness target handles returned in observations, targetDelta, or Agent Tabs responses.',
      'Do not call browser_claim_tab after browser.tabs.open(...); open already selects the new background Agent Tab for subsequent browser harness calls.',
      'browser_claim_tab cannot claim a chat-page tab; use browser_navigate or browser.tabs.open({ background: true }) to create an agent browser target first.',
    ],
    parameters: BrowserClaimTabParams,
    prepareArguments: prepareBrowserClaimTabArguments,
    execute: async (_toolCallId, params) => executeBrowserHarnessRpcTool('browser_claim_tab', params),
  },
  {
    name: 'browser_run',
    description:
      'Run JavaScript in a persistent Sol browser workbench for the active tab. Globals include agent, browser, tab, page, helpers, context, sleep, fetch, AbortController, and cdp. agent.browsers exposes the Sol browser facade; tab.solwright exposes Playwright-shaped locators plus observe, snapshot, controls, selectOption, dragAndDrop, and expectPopup; tab.inspect/tab.inspectRoutes provide safe inventories; tab.playwright exposes compatibility locators and waits; tab.autofill/tab.passwords expose browser-owned autofill handoff; tab.cua/tab.dom_cua/tab.clipboard expose visible interaction fallbacks.',
    promptSnippet:
      'browser_run: execute a persistent JavaScript cell with browser, tab, tab.solwright, tab.inspectRoutes, tab.playwright, page, helpers, context, sleep, fetch, and cdp. Use tab.solwright.getByRole/getByText/locator for interactions and globalThis.* for reusable state across calls.',
    promptGuidelines: [
      'If the Browser Context already names the active currentBrowserTab, use browser_run immediately; do not spend a tool call on browser_tabs or browser_claim_tab just to confirm it.',
      'Use tab.inspect() or tab.inspectRoutes({ urls, limit }) first for safe page audits, route crawls, form summaries, and button inventories; they avoid hidden/password values and restore the starting URL by default.',
      'Use tab.solwright.getByRole/getByText/getByLabel/locator as the default interaction layer; its terminal actions are backed by the browser transport instead of ad hoc page strings.',
      'Use tab.solwright.observe() or tab.solwright.controls() for the same semantic observation returned by browser_observe without a new tool call.',
      'For Headless UI/Radix/shadcn-style combobox/listbox/menu flows, try await tab.solwright.selectOption({ control: /label/i, option: /name/i }) before coordinate clicks or custom DOM probing.',
      'Use await browser.tabs.open({ url, background: true }) to create an inactive real Sol tab in the Agent Tabs group. The opened tab becomes the agent-selected browser target for later browser harness calls without focusing the UI.',
      'Use browser.tabs.claim({ tabId|browserTabId|targetId|url }) only for existing user tabs or popups you did not just open; claim selects the agent target but does not focus the UI. Use browser.tabs.focus(...) only when the user explicitly wants the tab brought to the foreground.',
      'Wrap clicks that should open a tab/window in await tab.solwright.expectPopup(async () => locator.click()); then claim result.targetDelta.opened[0].targetId with browser.tabs.claim(...) only if the popup was not already selected.',
      'Use tab.playwright.evaluate/locator/frameLocator/getByRole/getByText/waitForLoadState/waitForURL for compact route crawls, form audits, iframe work, and deterministic DOM work.',
      'Locators traverse open shadow roots, locator.click/fill/type/press auto-scroll matching elements into view, and locator.scrollIntoViewIfNeeded() is available when scroll position matters.',
      'For visible controls in shadow-root, iframe, or scroll-heavy pages, try role/text locators first and only fall back to custom DOM topology probing when the locator fails.',
      'Use the observation and locator helpers to act directly; avoid spending a turn narrating DOM-topology guesses before acting.',
      'Use tab.goto(url) for in-tab navigation after browser_navigate or browser.tabs.open has selected an agent browser target; use browser_navigate when starting from full-screen chat.',
      'Trust the documented facade methods and write the crawl/audit loop directly; avoid spending cells probing whether tab.goto, locators, or waitForLoadState exist.',
      'For inspect-many-pages tasks, aim for one browser_navigate plus one compact browser_run loop, with extra cells only for genuinely new interactions or recovery.',
      'Use globalThis.* for cached selectors, page summaries, helper functions, or workflow state that should survive the next browser_run call.',
      'After native actions or browser_run cells, inspect targetDelta/delta/observation before adding screenshot/wait churn.',
      'For browser-owned password/autofill suggestions, use tab.autofill.state/trigger/accept/dismiss or tab.passwords.fillBestMatch; do not select native popup rows with keyboard choreography or coordinates.',
      'Use tab.screenshot(), tab.dom_cua, or tab.cua.click/drag only when visible UI fidelity or native input matters.',
      'Do not return hidden input values, password values, cookies, auth codes, or tokens from page.evaluate; use page.safeDomSummary() or return labels/types/names only.',
    ],
    parameters: BrowserRunParams,
    prepareArguments: prepareBrowserRunArguments,
    execute: async (_toolCallId, params) => executeBrowserHarnessRpcTool('browser_run', params),
  },
  {
    name: 'figma_run',
    description:
      'Run JavaScript against the Figma Plugin API in the user\'s open Figma editor, through the Sol Bridge plugin (Track B). The `figma` global is in scope, giving the true node tree, local variables, real selection, canvas edits, and exact asset export that the cookie/Dev-Mode read tier cannot reach. Returns connected:false when the bridge plugin is not running — fall back to the cookie tier then. Gate any document-mutating call behind explicit user confirmation.',
    promptSnippet:
      'figma_run: execute Figma Plugin-API JS (figma.*) in the open editor via the Sol Bridge plugin — paginate the node tree, select nodes, edit the canvas, export assets. Confirm before any write. Falls back (connected:false) when the bridge is not connected.',
    promptGuidelines: [
      'Use figma_run only for things the cookie/Dev-Mode read tier cannot do: full node-tree pagination, local (unpublished) variables, true node selection, canvas edits, and exact node export. For published tokens, comments, versions, file metadata, and renders, prefer the cookie helper.',
      'Paginate large trees: list pages via figma.root.children, then drill one level per call by node id (id/type/name/x/y/w/h only). Do not dump the whole tree.',
      'Set figma.skipInvisibleInstanceChildren = true before findAll* for speed; call figma.setCurrentPageAsync at most once per figma_run.',
      'For an image/asset, return { image: { mimeType: "image/png", data: figma.base64Encode(await node.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: 2 } })) } } — one scaled image, never a stack.',
      'Confirm with the user before any document-mutating figma_run (creating/moving/restyling nodes); reads need no confirmation.',
      'If the result reports connected:false, tell the user to launch the "Sol Bridge" plugin in the open Figma file, and use the cookie/Dev-Mode read tier meanwhile.',
    ],
    parameters: FigmaRunParams,
    prepareArguments: prepareFigmaRunArguments,
    execute: async (_toolCallId, params) => executeBrowserHarnessRpcTool('figma_run', params),
  },
  {
    name: 'browser_save_skill',
    description:
      'Persist a reusable local browser helper, domain skill, interaction skill, or workflow skill in the current Sol harness workspace. Workflow skills create SKILL.md plus an ATTEMPTS.md ledger.',
    promptSnippet:
      'browser_save_skill: save reusable helpers or process-oriented browser workflows after a pattern proves repeatable; workflow skills include ATTEMPTS.md.',
    parameters: BrowserSaveSkillParams,
    prepareArguments: prepareBrowserSaveSkillArguments,
    execute: async (_toolCallId, params) => executeBrowserHarnessRpcTool('browser_save_skill', params),
  },
  {
    name: 'done',
    description: 'Signal that browser-harness work is complete.',
    promptSnippet: 'done: signal that the browser harness task is complete.',
    parameters: DoneParams,
    prepareArguments: sanitizeObjectInput,
    execute: async (_toolCallId, params) =>
      browserHarnessToolResult({
        ok: true,
        done: true,
        message: params && typeof params.message === 'string' ? params.message : 'Done.',
      }),
  },
]

export const BROWSER_HARNESS_TOOL_DEFINITIONS: ToolDefinition[] = BROWSER_HARNESS_TOOL_DEFINITIONS_RAW.map(
  (definition) => ({ ...definition, label: getBrowserHarnessDisplayName(definition.name) }),
)
