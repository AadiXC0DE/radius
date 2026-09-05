import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { agentHarnessManifestYaml } from '../../src/main/extensions/agent-harnesses/claude-code/manifest.generated.ts'
import { ExternalAgentHarnessProcessManager } from '../../src/main/lib/agent-runtime/extensions/external-process-manager.ts'
import { parseAgentHarnessManifest } from '../../src/main/lib/agent-runtime/extensions/loader.ts'
import { openFileInRadiusTab } from '../../src/main/lib/agent-runtime/open-path.ts'

test('Claude worker returns CLI and isolated settings paths over RPC for the host to open', { timeout: 20_000 }, async (context) => {
  const rootPath = await mkdtemp(join(tmpdir(), 'radius-claude-settings-tab-'))
  const userHomePath = join(rootPath, 'Claude home #1')
  const previousEnv = process.env
  process.env = {
    ...previousEnv,
    BROWSER_SHELL_USER_CLAUDE_HOME: userHomePath,
    BROWSER_SHELL_RADIUS_CLAUDE_HOME: join(rootPath, 'radius-claude'),
  }
  const manifest = parseAgentHarnessManifest(agentHarnessManifestYaml, 'claude-settings-tab-test')
  manifest.activation = {
    type: 'external-process',
    command: process.execPath,
    args: [
      fileURLToPath(import.meta.resolve('tsx/cli')),
      '--tsconfig', fileURLToPath(new URL('../../tsconfig.test.json', import.meta.url)),
      fileURLToPath(new URL('../../src/main/lib/agent-runtime/extensions/agent-harness-worker.ts', import.meta.url)),
      '--provider', 'claude-code',
      '--extension-id', 'claude-code',
    ],
    envAllowlist: ['BROWSER_SHELL_USER_CLAUDE_HOME', 'BROWSER_SHELL_RADIUS_CLAUDE_HOME'],
  }
  const manager = new ExternalAgentHarnessProcessManager({
    descriptor: {
      manifest,
      sourceLabel: 'claude-settings-tab-test',
      trustLevel: 'dev',
      activationMode: 'external-process-required',
      packageSource: 'dev',
    },
  })
  context.after(async () => {
    try {
      await manager.shutdown()
    } finally {
      process.env = previousEnv
      await rm(rootPath, { recursive: true, force: true })
    }
  })

  const settingsPath = join(userHomePath, 'settings.json')
  const isolatedSettingsPath = join(rootPath, 'radius-claude', 'api-key', 'settings.json')
  const existingSettings = '{"model":"configured-model"}\n'
  await mkdir(userHomePath, { recursive: true })
  await writeFile(settingsPath, existingSettings)

  const openedUrls: string[] = []
  for (const action of [
    { actionId: 'claude.openSettings' },
    { actionId: 'claude.openActiveSettings', setupLaneId: 'claude-cli' },
    { actionId: 'claude.openActiveSettings', setupLaneId: 'claude-api-key' },
    { actionId: 'claude.openIsolatedSettings', setupLaneId: 'claude-api-key' },
  ]) {
    const result = await manager.executeSettingsAction(action)
    assert.ok(result?.openFilePath)
    await openFileInRadiusTab(result.openFilePath, (url) => {
      openedUrls.push(url)
    })
  }

  assert.deepEqual(openedUrls, [
    pathToFileURL(settingsPath).href,
    pathToFileURL(settingsPath).href,
    pathToFileURL(isolatedSettingsPath).href,
    pathToFileURL(isolatedSettingsPath).href,
  ])
  assert.equal(await readFile(settingsPath, 'utf8'), existingSettings)
  assert.deepEqual(JSON.parse(await readFile(isolatedSettingsPath, 'utf8')), {
    $schema: 'https://json.schemastore.org/claude-code-settings.json',
  })
})
