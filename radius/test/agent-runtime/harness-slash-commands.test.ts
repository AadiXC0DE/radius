import assert from 'node:assert/strict'
import test from 'node:test'

import { createRuntimeManagedAgentExtensionRegistry } from '../../src/main/lib/agent-runtime/extensions/registry.ts'
import type { RuntimeManagedAgentExtension } from '../../src/main/lib/agent-runtime/extensions/types.ts'
import { parseAgentHarnessManifest } from '../../src/main/lib/agent-runtime/extensions/loader.ts'
import {
  normalizeAgentHarnessRuntimeCatalogs,
} from '../../src/shared/agent-runtime/harness-model-catalog.ts'
import {
  composerVisibleSlashCommands,
  normalizeAgentHarnessSlashCommands,
  slashCommandInvokeMode,
  slashCommandSendText,
  type AgentHarnessSlashCommand,
} from '../../src/shared/agent-runtime/harness-slash-commands.ts'
import { createClaudeCodeModelCatalog } from '../../src/shared/claude-code/claude-code-model-catalog.ts'

function acmeExtension(overrides: Partial<RuntimeManagedAgentExtension> = {}): RuntimeManagedAgentExtension {
  return {
    id: 'acme',
    provider: 'acme-harness',
    rawAdapter: 'acme',
    models: {
      list: () => ({
        provider: 'acme-harness',
        label: 'Acme Harness',
        shortLabel: 'Acme',
        defaultModel: 'acme-harness/fast',
        commands: [{ name: 'compact', description: 'From catalog' }],
        models: [{ id: 'acme-harness/fast', label: 'Fast' }],
      }),
    },
    turn: {
      start: async () => {},
      abort: () => {},
    },
    ...overrides,
  }
}

test('slash command normalization strips slashes, dedupes, and drops malformed entries', () => {
  const commands = normalizeAgentHarnessSlashCommands([
    { name: '/compact', description: 'Summarize', handling: { kind: 'passthrough', invoke: 'immediate' } },
    { name: 'compact', description: 'Duplicate loses' },
    { name: 'review', argumentHint: '[pr]', visibility: 'unlisted' },
    { name: '   ' },
    { description: 'no name' },
    // radius-ui without an affordance can never be driven: dropped entirely.
    { name: 'plan', handling: { kind: 'radius-ui' } },
    { name: 'checkpoint', handling: { kind: 'radius-ui', affordance: 'checkpoints.panel' } },
    'not-an-object',
  ])

  assert.deepEqual(commands?.map((command) => command.name), ['compact', 'review', 'checkpoint'])
  assert.equal(commands?.[0]?.description, 'Summarize')
  assert.deepEqual(commands?.[0]?.handling, { kind: 'passthrough', invoke: 'immediate' })
  assert.equal(commands?.[1]?.visibility, 'unlisted')
  assert.deepEqual(commands?.[2]?.handling, { kind: 'radius-ui', affordance: 'checkpoints.panel' })
})

test('composer visibility hides unlisted commands and radius-ui commands without a registered affordance', () => {
  const commands: readonly AgentHarnessSlashCommand[] = [
    { name: 'compact' },
    { name: 'review', visibility: 'unlisted' },
    { name: 'plan', handling: { kind: 'radius-ui', affordance: 'plan.panel' } },
    { name: 'checkpoint', handling: { kind: 'radius-ui', affordance: 'checkpoints.panel' } },
  ]

  const visible = composerVisibleSlashCommands(commands, new Set(['checkpoints.panel']))
  assert.deepEqual(visible.map((command) => command.name), ['compact', 'checkpoint'])
  assert.deepEqual(composerVisibleSlashCommands(undefined, new Set()), [])
})

test('invoke mode defaults: argument-taking commands compose, argument-less dispatch immediately', () => {
  assert.equal(slashCommandInvokeMode({ name: 'compact' }), 'immediate')
  assert.equal(slashCommandInvokeMode({ name: 'review', argumentHint: '[pr]' }), 'composed')
  assert.equal(
    slashCommandInvokeMode({ name: 'compact', argumentHint: '[focus]', handling: { kind: 'passthrough', invoke: 'immediate' } }),
    'immediate',
  )
  assert.equal(slashCommandSendText({ name: 'compact' }), '/compact')
})

test('runtime catalog normalization carries harness slash commands', () => {
  const catalogs = normalizeAgentHarnessRuntimeCatalogs({
    'acme-harness': {
      provider: 'acme-harness',
      label: 'Acme Harness',
      shortLabel: 'Acme',
      defaultModel: 'acme-harness/fast',
      commands: [
        { name: '/compact', description: 'Summarize' },
        { name: 42 },
      ],
      models: [{ id: 'acme-harness/fast', label: 'Fast' }],
    },
  })

  assert.deepEqual(
    catalogs['acme-harness']?.commands?.map((command) => command.name),
    ['compact'],
  )
})

test('registry keeps catalog-declared commands when the harness has no commands facet', () => {
  const registry = createRuntimeManagedAgentExtensionRegistry([acmeExtension()])
  const catalog = registry.listRuntimeCatalogs()['acme-harness']
  assert.deepEqual(catalog?.commands, [{ name: 'compact', description: 'From catalog' }])
})

test('registry treats the commands facet as authoritative, including curating down to none', () => {
  const withFacet = createRuntimeManagedAgentExtensionRegistry([acmeExtension({
    commands: { list: () => [{ name: 'review', description: 'From facet' }] },
  })])
  assert.deepEqual(
    withFacet.listRuntimeCatalogs()['acme-harness']?.commands,
    [{ name: 'review', description: 'From facet' }],
  )

  const suppressed = createRuntimeManagedAgentExtensionRegistry([acmeExtension({
    commands: { list: () => [] },
  })])
  assert.equal(suppressed.listRuntimeCatalogs()['acme-harness']?.commands, undefined)
})

test('manifest runtimeCatalog commands parse for external harnesses', () => {
  const manifest = parseAgentHarnessManifest(`
schemaVersion: 1
id: acme
kind: agent-harness
version: 0.1.0
entry: ./index.ts
runtime:
  provider: acme-harness
  rawAdapter: acme
runtimeCatalog:
  label: Acme Harness
  shortLabel: Acme
  defaultModel: acme-harness/fast
  commands:
    - name: compact
      description: Summarize this conversation
    - name: plan
      handling:
        kind: radius-ui
        affordance: plan.panel
  models:
    - id: acme-harness/fast
      label: Fast
`, 'harness-slash-commands-test')

  assert.deepEqual(
    manifest.runtimeCatalog?.commands?.map((command) => command.name),
    ['compact', 'plan'],
  )
  assert.deepEqual(
    manifest.runtimeCatalog?.commands?.[1]?.handling,
    { kind: 'radius-ui', affordance: 'plan.panel' },
  )
})

test('Claude Code harness catalog elevates its curated slash commands', () => {
  const catalog = createClaudeCodeModelCatalog()
  const compact = catalog.commands?.find((command) => command.name === 'compact')
  assert.ok(compact, 'claude-code catalog declares /compact')
  assert.equal(slashCommandInvokeMode(compact), 'immediate')
  // The curated list only contains commands deliverable as message text —
  // TUI-only CLI commands must never be elevated.
  for (const name of ['login', 'config', 'mcp', 'help']) {
    assert.equal(catalog.commands?.some((command) => command.name === name), false)
  }
})
