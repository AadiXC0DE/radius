import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { browserSessions } from '../session/index.ts'

import { parseBrowserNavigateInput } from './browser-harness-inputs.ts'
import { normalizeBrowserHarnessTab } from './browser-harness-observation.ts'
import { domainSkillDisclosureForUrl } from './domain-skill-disclosure.ts'

import { normalizedOpenedPage } from './session-tabs.ts'
import { observe } from './shared.ts'

/**
 * Backing implementation for the `browser_navigate` tool. The session supplies
 * the durable target (seeding a borrowed side-chat page or creating an
 * agent-owned page on first use); `AgentPage.goto` supplies the one navigation
 * contract — a freshly created page's in-flight newtab load is the tolerated
 * superseded abort, while genuine load failures reach the agent as tool
 * errors in both chat modes.
 */
export async function navigate(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { url, timeoutMs, groupTitle } = parseBrowserNavigateInput(input)
  const session = browserSessions.for(context)
  const { page, created } = await session.ensureActivePageWithInfo(context, {
    // Navigation carries explicit intent for a destination, so replacing a lost
    // target with a fresh tab here is correct (unlike a bare browser_run ensure).
    allowCreateOnLostTarget: true,
    ...(groupTitle ? { groupTitle } : {}),
  })
  await page.goto(url, { timeoutMs, label: 'browser_navigate' })

  const observation = await observe(page.wc, context)
  const domainSkillAvailable = await domainSkillDisclosureForUrl(context, session, page.wc.getURL())
  return {
    ok: true,
    tab: normalizeBrowserHarnessTab(context, page.wc),
    observation,
    ...(domainSkillAvailable ? { domainSkillAvailable } : {}),
    ...(created ? { opened: normalizedOpenedPage(page), background: true } : {}),
  }
}
