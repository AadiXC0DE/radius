import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { BUNDLED_AGENT_HARNESS_EXTENSIONS } from '../../src/main/extensions/agent-harnesses/bundled.ts'
import { AgentHarnessRegistryService } from '../../src/main/lib/agent-runtime/extensions/service.ts'

async function writeInstalledHarness(root: string, options: {
  id: string
  provider: string
  hash?: string
  platform?: string
  arch?: string
}): Promise<string> {
  const extensionRoot = join(root, options.id)
  const binRelativePath = join('bin', `${process.platform}-${process.arch}`, 'fake-harness.js')
  const binPath = join(extensionRoot, binRelativePath)
  const source = '#!/usr/bin/env node\nprocess.stdin.resume()\n'
  const hash = options.hash ?? createHash('sha256').update(source).digest('hex')
  await mkdir(join(extensionRoot, 'bin', `${process.platform}-${process.arch}`), { recursive: true })
  await writeFile(binPath, source, { mode: 0o755 })
  await chmod(binPath, 0o755)
  await writeFile(join(extensionRoot, 'manifest.yaml'), [
    'schemaVersion: 1',
    `id: ${options.id}`,
    'kind: agent-harness',
    'version: 0.1.0',
    'entry: ./index.js',
    'activation:',
    '  type: external-process',
    `  command: ${JSON.stringify(binRelativePath)}`,
    '  catalogSource: manifest',
    'runtime:',
    `  provider: ${options.provider}`,
    '  rawAdapter: fake',
    '  label: Fake Harness',
    '  harness: Fake Agent',
    'platforms:',
    `  - platform: ${options.platform ?? process.platform}`,
    `    arch: ${options.arch ?? process.arch}`,
    `    command: ${JSON.stringify(binRelativePath)}`,
    `    sha256: ${JSON.stringify(hash)}`,
    'runtimeCatalog:',
    '  label: Fake Harness',
    '  shortLabel: Fake',
    '  defaultModel: fake-model',
    '  models:',
    '    - id: fake-model',
    '      label: Fake Model',
    '',
  ].join('\n'))
  return extensionRoot
}

test('installed signed harness registers from ~/.radius/extensions layout', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-harness-registry-'))
  await writeInstalledHarness(root, { id: 'fake', provider: 'fake-provider' })

  const service = new AgentHarnessRegistryService({
    bundledDefinitions: [],
    extensionRoot: root,
    env: {},
  })

  assert.equal(service.getByProvider('fake-provider')?.id, 'fake')
  assert.equal(service.listStatuses().find((status) => status.id === 'fake')?.state, 'ready')
  assert.equal(service.listRuntimeCatalogs()['fake-provider']?.defaultModel, 'fake-model')
})

test('installed harness with invalid hash remains visible but unavailable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-harness-invalid-'))
  await writeInstalledHarness(root, { id: 'fake-invalid', provider: 'fake-invalid-provider', hash: 'f'.repeat(64) })

  const service = new AgentHarnessRegistryService({
    bundledDefinitions: [],
    extensionRoot: root,
    env: {},
  })

  const status = service.listStatuses().find((entry) => entry.id === 'fake-invalid')
  assert.equal(status?.state, 'invalid')
  assert.equal(service.getByProvider('fake-invalid-provider'), null)
  assert.equal(service.listRuntimeCatalogs()['fake-invalid-provider']?.models[0]?.disabled, true)
})

test('installed harness cannot override bundled provider ids', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-harness-conflict-'))
  await writeInstalledHarness(root, { id: 'codex-copy', provider: 'codex-bridge' })

  const service = new AgentHarnessRegistryService({
    bundledDefinitions: BUNDLED_AGENT_HARNESS_EXTENSIONS,
    extensionRoot: root,
    env: {},
  })

  assert.equal(service.getByProvider('codex-bridge')?.id, 'codex')
  const conflict = service.listStatuses().find((entry) => entry.id === 'codex-copy')
  assert.equal(conflict?.state, 'conflict')
})

test('unsupported platform installed harness appears unavailable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-harness-platform-'))
  await writeInstalledHarness(root, {
    id: 'fake-platform',
    provider: 'fake-platform-provider',
    platform: 'unsupported-radius-os',
    arch: 'unsupported-radius-arch',
  })

  const service = new AgentHarnessRegistryService({
    bundledDefinitions: [],
    extensionRoot: root,
    env: {},
  })

  const status = service.listStatuses().find((entry) => entry.id === 'fake-platform')
  assert.equal(status?.state, 'unsupported-platform')
  assert.equal(service.getByProvider('fake-platform-provider'), null)
  assert.equal(service.listRuntimeCatalogs()['fake-platform-provider']?.models[0]?.label, 'Harness unavailable')
})

test('installed harness enable and disable toggles registry availability', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-harness-disabled-'))
  await writeInstalledHarness(root, { id: 'fake-toggle', provider: 'fake-toggle-provider' })

  const service = new AgentHarnessRegistryService({
    bundledDefinitions: [],
    extensionRoot: root,
    env: {},
  })
  assert.equal(service.getByProvider('fake-toggle-provider')?.id, 'fake-toggle')

  service.setEnabled('fake-toggle', false)
  assert.equal(service.listStatuses().find((entry) => entry.id === 'fake-toggle')?.state, 'disabled')
  assert.equal(service.getByProvider('fake-toggle-provider'), null)

  service.setEnabled('fake-toggle', true)
  assert.equal(service.listStatuses().find((entry) => entry.id === 'fake-toggle')?.state, 'ready')
  assert.equal(service.getByProvider('fake-toggle-provider')?.id, 'fake-toggle')
})

test('ready installed harness settings rows come from config.toml', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-harness-config-'))
  const extensionRoot = await writeInstalledHarness(root, { id: 'fake-config', provider: 'fake-config-provider' })
  await writeFile(join(extensionRoot, 'config.toml'), [
    'schemaVersion = 1',
    'id = "fake-config"',
    'label = "Configured Fake"',
    'logo = "sparkles"',
    'runtimeProvider = "fake-config-provider"',
    'models = ["Fake Model"]',
    'settings = ["Custom setting"]',
    'capabilities = ["Custom capability"]',
    '',
    '[[setupLanes]]',
    'id = "custom"',
    'label = "Custom setup"',
    'credentialType = "none"',
    'configTarget = "agent-directory"',
    '',
  ].join('\n'))

  const service = new AgentHarnessRegistryService({
    bundledDefinitions: [],
    extensionRoot: root,
    env: {},
  })

  const sources = service.listSettingsConfigSources()
  const installedSource = sources.find((source) => source.sourceLabel === join(extensionRoot, 'config.toml'))
  assert.ok(installedSource)
  assert.match(installedSource.toml, /Configured Fake/)
})
