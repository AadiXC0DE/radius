/**
 * Layer C of the two-layer sandbox: command-gating.
 *
 * The workbench (Layer A) is permissive about *which JS globals exist*, and the
 * page door (Layer B) is read-only by default. Neither of those is where the
 * real risk lives - the risk is in the *effects* a command produces:
 * navigating somewhere, clicking/typing on a live page, or making network
 * requests. This module is the single chokepoint those effectful commands flow
 * through, modelled on Codex Chrome's `ensureCommandAllowed`.
 *
 * Each command is classified:
 *  - `none`       - no page effect and no URL (pure reads, inspection). Always
 *                   allowed; callers generally don't need to gate these.
 *  - `targetUrl`  - carries a destination URL (navigation, page-backed fetch).
 *                   Checked against the origin policy below.
 *  - `currentTab` - mutates the currently targeted tab (click, fill, type,
 *                   select, press). Allowed unless the current target is a
 *                   disallowed surface (the chat page).
 *
 * Origin policy (intentionally conservative so legitimate cross-site browsing
 * keeps working):
 *  - the chat page (`radius://chat`) is never a valid navigation/fetch
 *    target or action surface;
 *  - `file:` URLs are blocked for navigation and fetch (local file access);
 *  - everything else is allowed.
 *
 * Interactive elicitation: the guard accepts an optional `elicit` hook so a
 * future UI prompt ("allow the agent to navigate to <origin>?") can override
 * the static decision. Radius does not yet expose a browser-harness elicitation
 * path, so when no hook is provided the static policy is authoritative. This
 * keeps the chokepoint and classification in place without fabricating a
 * prompt surface that does not exist.
 */
import { isChatSurfaceUrl } from '../../session/chat-surface-url.ts'
import { validateBrowserCursorInput } from '../../cursor/activity-scope.ts'

export type BrowserRunCommandKind = 'none' | 'targetUrl' | 'currentTab'

export type BrowserRunCommand =
  | { kind: 'none'; action: string }
  | { kind: 'targetUrl'; action: string; url: string }
  | { kind: 'currentTab'; action: string; currentUrl: string }

export type BrowserRunCommandDecision =
  | { allowed: true }
  | { allowed: false; reason: string }

export type BrowserRunCommandElicitor = (
  command: BrowserRunCommand,
  staticDecision: BrowserRunCommandDecision,
) => BrowserRunCommandDecision | Promise<BrowserRunCommandDecision>

const ALLOW: BrowserRunCommandDecision = { allowed: true }

function deny(reason: string): BrowserRunCommandDecision {
  return { allowed: false, reason }
}

function urlScheme(raw: string): string | null {
  try {
    return new URL(raw).protocol.toLowerCase()
  } catch {
    return null
  }
}

/**
 * Pure, synchronous origin policy. Exposed for reuse/testing; the async
 * `ensureBrowserRunCommandAllowed` layers optional elicitation on top.
 */
export function classifyBrowserRunCommand(command: BrowserRunCommand): BrowserRunCommandDecision {
  if (command.kind === 'targetUrl') {
    if (isChatSurfaceUrl(command.url)) {
      return deny(
        `${command.action} to the chat page is not allowed. Use browser_navigate or browser.tabs.open({ background: true, groupTitle }) to create an agent browser target first.`,
      )
    }
    if (urlScheme(command.url) === 'file:') {
      return deny(`${command.action} to file: URLs is blocked from the browser sandbox.`)
    }
    return ALLOW
  }
  if (command.kind === 'currentTab') {
    if (isChatSurfaceUrl(command.currentUrl)) {
      return deny(
        `${command.action} cannot run against the chat page. Navigate the agent tab to a real page first.`,
      )
    }
    return ALLOW
  }
  return ALLOW
}

/**
 * Single entry point every effectful `browser_run` command should route
 * through. Throws when the command is disallowed (either by the static policy
 * or by an elicitation hook that declines), otherwise resolves.
 */
export async function ensureBrowserRunCommandAllowed(
  command: BrowserRunCommand,
  elicit?: BrowserRunCommandElicitor,
): Promise<void> {
  if (command.kind !== 'none') validateBrowserCursorInput()
  const staticDecision = classifyBrowserRunCommand(command)
  const decision = elicit ? await elicit(command, staticDecision) : staticDecision
  if (command.kind !== 'none') validateBrowserCursorInput()
  if (!decision.allowed) {
    throw new Error(decision.reason)
  }
}
