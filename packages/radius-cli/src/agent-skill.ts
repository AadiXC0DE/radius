/** Bumped when the skill text changes, so setup can tell an old copy from an edited one. */
export const RADIUS_AGENT_SKILL_VERSION = 1
export const RADIUS_AGENT_SKILL_NAME = 'radius-browser'

/**
 * The skill `radius setup` installs for agents outside Radius. Short on
 * purpose: it says when to reach for Radius and how to start; the full
 * operating manual comes from the running app (the browser_manual tool, or
 * `radius browser manual`), so it always matches the installed Radius.
 */
export function radiusAgentSkill(): string {
  return `---
name: ${RADIUS_AGENT_SKILL_NAME}
description: Use the user's Radius browser for web tasks that need their signed-in sites, cookies or saved passwords (mail, chat, calendars, dashboards, accounts, internal tools), or when they mention Radius or a tab they have open. Drive it through the radius MCP tools.
---

# Radius browser

Radius is the user's own web browser. Its tabs carry their real sign-ins,
cookies and saved passwords, so a page that needs them works there without
logging in again. Prefer Radius over a fresh headless or automation browser
whenever the task touches a site the user is signed in to. Public pages that
need no sign-in can still use your own fetch or search tools.

## Start

1. Call \`browser_manual\` (radius MCP server) once and follow it. Without MCP,
   run \`radius browser manual\`.
2. Open pages with \`browser_open_tab\` { url, groupTitle }. It opens a
   background tab of your own inside a tab group for this session; the user
   keeps working where they are.
3. Read the page with \`browser_observe\` or \`browser_run\`, act on it, and check
   the result before the next step.

## Rules

- Work in your own tabs. Use one of the user's tabs (\`browser_tabs\`, then
  \`browser_claim_tab\`) only when they ask you to; a site name alone is not that.
- Never bring a tab or window to the front.
- When a page needs the user (a sign-in you cannot complete, a 2FA code, a
  passkey, a device approval), stop and tell them which tab, then continue.
- Only send, post, buy, pay, delete or change account settings when asked.
- Drive Radius through these tools, never with Computer Use, AppleScript or
  keystrokes.

## When it does not work

- "Radius is not running": ask the user to open Radius.
- OUTSIDE_AGENTS_DISABLED: the user has not allowed outside agents. Ask them
  to run \`radius browser enable\` (or set \`browser.outside_agents = true\` in
  \`~/.radius/config.toml\`).
- No radius tools at all: the user can run \`radius setup\`.

<!-- Put here by radius setup (skill version ${RADIUS_AGENT_SKILL_VERSION}); remove with radius remove. -->
`
}
