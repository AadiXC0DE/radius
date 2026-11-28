// The `browser` automation resource: what `radius mcp`, `radius browser …` and
// `radius setup` send over the automation socket. Only a person's token reaches
// it (agents inside Radius already have the browser tools; one must not be able
// to switch outside access on). Page content flows through here, so these
// commands are answered directly and never echoed to `radius events`.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Socket } from 'node:net'

import type { RadiusAutomationCommand } from '@sandbox-technologies/radius-cli/protocol'
import { getRadiusConfig } from '@main/features/settings/radius-config'
import { RADIUS_BROWSER_USE_SKILL_ID } from '@main/lib/browser-use/skill-reference.ts'
import { seedBundledDefaultSkills } from '@main/lib/skills/default-skills.ts'
import { getRadiusSkillsDir, stripSkillFrontmatter } from '@main/lib/skills/skills-service.ts'

import { outsideBrowserManual } from './outside-browser-tools.ts'
import {
  callOutsideBrowserTool,
  closeAllOutsideBrowserSessions,
  closeOutsideBrowserSessionOnSocket,
  listOutsideBrowserTools,
  openOutsideBrowserSession,
  type OutsideBrowserHost,
} from './outside-browser-sessions.ts'

/** `[browser] outside_agents = true` in ~/.radius/config.toml. Off unless the person turns it on. */
export function isOutsideBrowserAccessEnabled(): boolean {
  const browser = getRadiusConfig().read().browser
  return Boolean(browser && typeof browser === 'object' && (browser as Record<string, unknown>).outside_agents === true)
}

async function setOutsideBrowserAccess(enabled: boolean): Promise<void> {
  getRadiusConfig().update([{ path: ['browser', 'outside_agents'], value: enabled }])
  if (!enabled) await closeAllOutsideBrowserSessions()
}

async function readOutsideBrowserManual(): Promise<string> {
  // Radius seeds its bundled skills when the skills registry first loads (a
  // chat). An outside agent can arrive before any chat has run, so seed here
  // too; seeding is idempotent and never overwrites an edited copy.
  await seedBundledDefaultSkills(getRadiusSkillsDir()).catch(() => undefined)
  const path = join(getRadiusSkillsDir(), RADIUS_BROWSER_USE_SKILL_ID, 'SKILL.md')
  if (!existsSync(path)) {
    throw Object.assign(new Error('The Radius browser manual is not installed yet; open Radius once to seed it'), {
      code: 'CAPABILITY_UNAVAILABLE',
    })
  }
  return outsideBrowserManual(stripSkillFrontmatter(readFileSync(path, 'utf8')))
}

function requireEnabled(): void {
  if (isOutsideBrowserAccessEnabled()) return
  throw Object.assign(
    new Error('Agents outside Radius are not allowed to use the browser. Ask the user to run `radius browser enable` (or set browser.outside_agents = true in ~/.radius/config.toml).'),
    {
      code: 'OUTSIDE_AGENTS_DISABLED',
      details: { hint: 'The user turns it on with: radius browser enable', command: 'radius browser enable' },
    },
  )
}

export function isOutsideBrowserCommand(command: RadiusAutomationCommand): boolean {
  return command.resource === 'browser'
}

export async function executeOutsideBrowserCommand(
  command: RadiusAutomationCommand,
  socket: Socket,
  host: OutsideBrowserHost,
): Promise<unknown> {
  const options = command.options ?? {}
  switch (command.verb) {
    case 'status':
      return { enabled: isOutsideBrowserAccessEnabled() }
    case 'enable':
      await setOutsideBrowserAccess(true)
      return { enabled: true }
    case 'disable':
      await setOutsideBrowserAccess(false)
      return { enabled: false }
    case 'manual':
      return { text: await readOutsideBrowserManual() }
    case 'tools': {
      // The tools list must not depend on the manual: a client that cannot
      // list tools never offers them, and browser_manual reports its own error.
      const instructions = await readOutsideBrowserManual().catch(() => null)
      return {
        enabled: isOutsideBrowserAccessEnabled(),
        tools: await listOutsideBrowserTools(),
        ...(instructions ? { instructions } : {}),
      }
    }
    case 'session-open':
      requireEnabled()
      return openOutsideBrowserSession(socket, host, {
        ...(typeof options.windowId === 'string' ? { windowId: options.windowId } : {}),
      })
    case 'call':
      requireEnabled()
      return callOutsideBrowserTool(socket, host, {
        sessionId: command.subject,
        name: options.name,
        arguments: options.arguments,
      })
    case 'session-close':
      await closeOutsideBrowserSessionOnSocket(socket, command.subject)
      return { closed: true }
    default:
      throw Object.assign(new Error(`Unsupported browser command: ${command.verb}`), { code: 'CAPABILITY_UNAVAILABLE' })
  }
}
