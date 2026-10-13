import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  ensureAgentRuntimeExecutable,
  resolveAgentRuntimeInstallMetadata,
  resolveAgentRuntimeRoot,
} from '../../src/main/lib/agent-runtime/binary-installer.ts'
import { createRadiusHarnessWorkerEnv } from '../../src/main/lib/agent-runtime/extensions/external-process-manager.ts'
import { resolveAvailableCodexAppServerCommand } from '../../src/main/lib/codex/binary.ts'
import { refreshCodexAppServerAccountInfo } from '../../src/main/lib/codex/account-info.ts'
import { CodexAppServerClient } from '../../src/main/lib/codex/app-server-client.ts'
import { fetchCodexBridgeModelCatalog } from '../../src/main/lib/codex/model-catalog.ts'
import { createCodexBridgeModelCatalog } from '../../src/shared/codex/codex-bridge-model-catalog.ts'
import { createHarnessModelCatalogRefresher } from '../../src/main/features/settings/harness-model-catalog-refresh.ts'
import type { RuntimeManagedAgentExtension } from '../../src/main/lib/agent-runtime/extensions/types.ts'

test('packaged workers share the startup runtime root without development overrides', () => {
  const parentEnv = {}
  const userDataPath = path.join(tmpdir(), 'Radius profile')
  const workerEnv = createRadiusHarnessWorkerEnv({}, { userDataPath }, {}, parentEnv)

  assert.equal(resolveAgentRuntimeRoot(parentEnv), path.join(homedir(), '.radius', 'agent-runtimes'))
  assert.equal(resolveAgentRuntimeRoot(workerEnv), resolveAgentRuntimeRoot(parentEnv))
  assert.equal(workerEnv.RADIUS_USER_DATA_PATH, userDataPath)
  assert.equal(workerEnv.BROWSER_SHELL_USER_DATA_DIR, undefined)
  assert.equal(workerEnv.CODEX_HOME, undefined)
})

test('worker runtime roots preserve parent overrides without changing credential or CLI paths', () => {
  for (const parentEnv of [
    { BROWSER_SHELL_USER_DATA_DIR: path.join(tmpdir(), 'dev-profile') },
    { RADIUS_USER_DATA_PATH: path.join(tmpdir(), 'host-profile') },
    { RADIUS_AGENT_RUNTIME_ROOT: 'relative-runtime-cache' },
  ]) {
    const workerEnv = createRadiusHarnessWorkerEnv(
      { RADIUS_AGENT_RUNTIME_ROOT: '/ignored-runtime-override' },
      { userDataPath: '/worker-profile', cliEnvironment: { PATH: '/radius-cli/bin' } },
      {},
      { ...parentEnv, CODEX_HOME: '/existing-codex-home' },
    )
    assert.equal(resolveAgentRuntimeRoot(workerEnv), resolveAgentRuntimeRoot(parentEnv))
    assert.ok(path.isAbsolute(workerEnv.RADIUS_AGENT_RUNTIME_ROOT ?? ''))
    assert.equal(workerEnv.RADIUS_USER_DATA_PATH, '/worker-profile')
    assert.equal(workerEnv.CODEX_HOME, '/existing-codex-home')
    assert.equal(workerEnv.PATH, '/radius-cli/bin')
  }
})

test('a worker discovers new Codex models after startup installs the upgraded runtime', {
  skip: process.platform === 'win32' ? 'POSIX executable fixture' : false,
  timeout: 15_000,
}, async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-model-upgrade-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const ids = ['gpt-6.1-sol', 'gpt-6-sol', 'gpt-6-luna']
  const source = path.join(root, 'source', 'package', 'bin', 'codex')
  mkdirSync(path.dirname(source), { recursive: true })
  writeFileSync(source, `#!${process.execPath}
const readline = require('node:readline');
const models = ${JSON.stringify(ids)}.map((id, index) => ({ id, model: id, displayName: id, isDefault: index === 0 }));
readline.createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.id == null) return;
  const result = message.method === 'account/read'
    ? { account: { type: 'chatgpt' } }
    : message.method === 'thread/start' ? { modelProvider: 'openai' }
    : message.method === 'model/list' ? { data: models }
    : {};
  process.stdout.write(JSON.stringify({ id: message.id, result }) + '\\n');
});
${'// pinned executable fixture\n'.repeat(50)}`)
  chmodSync(source, 0o755)
  const archive = path.join(root, 'codex.tgz')
  execFileSync('/usr/bin/tar', ['-czf', archive, '-C', path.join(root, 'source'), 'package'])
  const sri = (file: string) => `sha512-${createHash('sha512').update(readFileSync(file)).digest('base64')}`
  const manifestPath = path.join(root, 'manifest.json')
  writeFileSync(manifestPath, JSON.stringify({
    schemaVersion: 1,
    agents: { codex: {
      version: '0.159.2',
      platforms: { 'linux-x64': { chmod: ['package/bin/codex'], download: {
        url: 'https://registry.npmjs.org/@fixture/codex/-/codex.tgz',
        integrity: sri(archive),
        executablePath: 'package/bin/codex',
        fileIntegrities: { 'package/bin/codex': sri(source) },
      } } },
    } },
  }))
  // Separate host/worker data directories, with only an older worker runtime.
  // The explicit runtime root confines this install to the fixture filesystem.
  const parentEnv = { PATH: process.env.PATH, RADIUS_AGENT_RUNTIME_ROOT: path.join(root, 'startup-runtimes') }
  const userDataPath = path.join(root, 'Library', 'Application Support', 'Radius')
  const oldRuntime = path.join(userDataPath, 'agent-runtimes', 'codex', '0.152.1', 'linux-x64', 'codex')
  mkdirSync(path.dirname(oldRuntime), { recursive: true })
  writeFileSync(oldRuntime, 'old runtime must not satisfy the new pin')
  const workerEnv = createRadiusHarnessWorkerEnv({}, { userDataPath }, {}, parentEnv)
  workerEnv.CODEX_HOME = path.join(root, 'codex-home')
  const baseOptions = { agentId: 'codex' as const, manifestPath, platform: 'linux' as const, arch: 'x64' }
  const workerOptions = {
    ...baseOptions,
    cwd: root,
    moduleUrl: new URL('binary.ts', `file://${root}/`).href,
    runtimeRoot: resolveAgentRuntimeRoot(workerEnv),
  }
  let downloads = 0
  let fetches = 0
  let cached = createCodexBridgeModelCatalog()
  const statusErrors: string[] = []
  const clients: CodexAppServerClient[] = []
  t.after(() => clients.forEach((client) => client.close()))
  const extension: RuntimeManagedAgentExtension = {
    id: 'codex', provider: 'codex-bridge', rawAdapter: 'codex',
    settings: { status: async () => {
      try {
        await refreshCodexAppServerAccountInfo({
          cwd: root, env: workerEnv,
          commandResolver: () => resolveAvailableCodexAppServerCommand(workerOptions),
        })
        return { connected: true, credentialSource: 'auth-file', credentialType: 'oauth' }
      } catch (error) {
        statusErrors.push(String(error))
        return { connected: false, credentialSource: 'none', credentialType: 'none' }
      }
    } },
    models: {
      list: () => createCodexBridgeModelCatalog(),
      fetch: async () => {
        fetches += 1
        const command = await resolveAvailableCodexAppServerCommand(workerOptions)
        assert.ok(command)
        return await fetchCodexBridgeModelCatalog({}, {
          env: workerEnv,
          createClient: ({ env }) => {
            const client = new CodexAppServerClient({ command, cwd: root, env })
            clients.push(client)
            return client
          },
        })
      },
    },
    turn: { start: async () => {}, abort: () => {} },
  }
  const refresher = createHarnessModelCatalogRefresher({
    listExtensions: () => [extension], cacheCatalog: (catalog) => { cached = catalog },
    warn: (message, error) => assert.fail(`${message} ${error}`), now: Date.now,
  })
  await refresher.refresh()
  assert.equal(fetches, 0)
  assert.match(statusErrors[0] ?? '', /not installed yet/)

  const hostOptions = { ...baseOptions, runtimeRoot: resolveAgentRuntimeRoot(parentEnv) }
  const executable = await ensureAgentRuntimeExecutable({
    ...hostOptions,
    fetchImpl: async () => { downloads += 1; return new Response(readFileSync(archive)) },
  })
  assert.equal(executable, resolveAgentRuntimeInstallMetadata(workerOptions).executablePath)
  await refresher.refresh() // The host's ready notification retries discovery.
  assert.equal(fetches, 1)
  assert.deepEqual(cached.models.map((model) => model.runtimeModelId), ids)
  assert.equal(cached.providerDefaultModel, 'codex-bridge/gpt-6.1-sol')
  assert.equal(downloads, 1)
  assert.equal(readFileSync(oldRuntime, 'utf8'), 'old runtime must not satisfy the new pin')
})
