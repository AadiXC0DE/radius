import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { RADIUS_AUTOMATION_CAPABILITIES } from '@sandbox-technologies/radius-cli/protocol'

import {
  automationCapabilitiesForAccess,
  isAgentOutsideBrowserCommand,
} from '../../src/main/features/automation/automation-access-policy.ts'
import {
  OUTSIDE_BROWSER_OPEN_TAB_TOOL,
  OUTSIDE_BROWSER_SCOPE_ID,
  outsideBrowserContext,
  outsideBrowserManual,
  outsideBrowserTools,
} from '../../src/main/features/automation/outside-browser-tools.ts'
import { browserToolMcpDescription } from '../../src/main/lib/browser-use/mcp-result.ts'
import {
  createBrowserHarnessToolDefinitions,
  createFigmaBrowserToolDefinitions,
} from '../../src/main/lib/browser-use/tool-factory.ts'
import { stripSkillFrontmatter } from '../../src/main/lib/skills/skill-frontmatter.ts'

const unused = async () => ({ content: [] })
const definitions = [
  ...createBrowserHarnessToolDefinitions(unused),
  ...createFigmaBrowserToolDefinitions(unused),
]

test('outside agents see every chat browser tool with the same name, schema and description', () => {
  const tools = outsideBrowserTools(definitions)
  assert.equal(tools[0].name, OUTSIDE_BROWSER_OPEN_TAB_TOOL)
  const shared = tools.slice(1)
  assert.deepEqual(shared.map((tool) => tool.name), definitions.map((definition) => definition.name))
  for (const [index, definition] of definitions.entries()) {
    assert.equal(shared[index].inputSchema, definition.parameters, definition.name)
    // The Claude Code in-chat server builds its description the same way.
    assert.equal(shared[index].description, [definition.description, ...(definition.promptGuidelines ?? [])].join('\n'))
    assert.equal(shared[index].description, browserToolMcpDescription(definition))
  }
})

test('browser_open_tab requires a url and names no chat-only step', () => {
  const [openTab] = outsideBrowserTools([])
  assert.deepEqual((openTab.inputSchema as { required: string[] }).required, ['url'])
  assert.doesNotMatch(openTab.description, /RADIUS_TAB_ID/)
})

test('an outside session has its own identity and starts with no tab of the user\'s', () => {
  const lease = { requestId: 'r', turnId: 't', token: 'k' }
  const context = outsideBrowserContext({ sessionId: 'abc', controlLease: lease })
  assert.equal(context.identity.scopeId, OUTSIDE_BROWSER_SCOPE_ID)
  assert.equal(context.identity.conversationId, 'outside-abc')
  assert.equal(context.currentBrowserTab, undefined)
  assert.equal(context.attachedPages, undefined)
  assert.deepEqual(context.openBrowserTabs, [])
  assert.equal(context.controlLease, lease)
})

test('the outside manual drops chat-only sections and keeps the operating rules', () => {
  const shipped = stripSkillFrontmatter(readFileSync(
    join(process.cwd(), 'assets/default-skills/radius-browser-harness/SKILL.md'),
    'utf8',
  ))
  const manual = outsideBrowserManual(shipped)
  assert.match(manual, /^# Radius browser \(from outside Radius\)/)
  assert.match(manual, /browser_open_tab/)
  for (const dropped of ['## Sharing progress updates', '### Available Tools', '### Tabs And Targets', 'Constraint audit', 'Call done when']) {
    assert.equal(manual.includes(dropped), false, dropped)
  }
  for (const kept of ['### browser_run', '### Safety', '### CAPTCHA And Authentication', '### Verifying Outcomes', '### Saved Browser Skills']) {
    assert.ok(manual.includes(kept), kept)
  }
  // Built from the file, never written back to it.
  assert.equal(shipped, stripSkillFrontmatter(readFileSync(
    join(process.cwd(), 'assets/default-skills/radius-browser-harness/SKILL.md'),
    'utf8',
  )))
})

test('agents inside Radius cannot reach the outside-agent browser resource', () => {
  assert.equal(isAgentOutsideBrowserCommand({ resource: 'browser', verb: 'enable' }), true)
  assert.equal(isAgentOutsideBrowserCommand({ resource: 'tab', verb: 'open' }), false)
  const agent = automationCapabilitiesForAccess(RADIUS_AUTOMATION_CAPABILITIES, 'agent')
  assert.equal(Object.keys(agent).some((capability) => capability.startsWith('browser.')), false)
  const user = automationCapabilitiesForAccess(RADIUS_AUTOMATION_CAPABILITIES, 'user')
  assert.equal(user['browser.call'], 1)
})
