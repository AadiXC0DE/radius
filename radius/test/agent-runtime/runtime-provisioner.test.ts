import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import type {
  AgentRuntimeInstallMetadata,
  AgentRuntimeInstallerOptions,
  DownloadableAgentRuntimeId,
} from '../../src/main/lib/agent-runtime/binary-installer.ts'
import {
  AgentRuntimeProvisioner,
  type AgentRuntimeRetentionRecord,
} from '../../src/main/lib/agent-runtime/runtime-provisioner.ts'

type RuntimeState = {
  agents: Partial<Record<DownloadableAgentRuntimeId, AgentRuntimeRetentionRecord>>
}

function testProvisioner(beforeDownload?: () => Promise<void>) {
  const runtimeRoot = mkdtempSync(path.join(tmpdir(), 'radius-runtime-provisioner-'))
  const versions: Record<DownloadableAgentRuntimeId, string> = {
    codex: '1.0.0',
    'claude-code': '1.0.0',
    antigravity: '1.0.0',
  }
  const downloads: Record<DownloadableAgentRuntimeId, number> = {
    codex: 0,
    'claude-code': 0,
    antigravity: 0,
  }
  let now = 1_000

  const resolveMetadata = (options: AgentRuntimeInstallerOptions): AgentRuntimeInstallMetadata => {
    const version = versions[options.agentId]
    const target = 'darwin-arm64'
    const installDirectory = path.join(runtimeRoot, options.agentId, version, target)
    return {
      agentId: options.agentId,
      version,
      target,
      runtimeRoot,
      installDirectory,
      executablePath: path.join(installDirectory, 'agent'),
      markerPath: path.join(installDirectory, '.radius-runtime.json'),
      platform: 'darwin',
      arch: 'arm64',
    }
  }

  const ensureRuntime = async (options: AgentRuntimeInstallerOptions): Promise<string> => {
    const metadata = resolveMetadata(options)
    if (!existsSync(metadata.executablePath)) {
      downloads[options.agentId] += 1
      await beforeDownload?.()
      mkdirSync(metadata.installDirectory, { recursive: true })
      writeFileSync(metadata.executablePath, `${options.agentId}@${metadata.version}\n`)
    }
    return metadata.executablePath
  }

  const provisioner = new AgentRuntimeProvisioner({
    now: () => now,
    prefetchGraceMs: 30 * 24 * 60 * 60 * 1000,
    ensureRuntime,
    resolveMetadata,
  })

  return {
    runtimeRoot,
    versions,
    downloads,
    provisioner,
    setNow(value: number) {
      now = value
    },
    metadata(agentId: DownloadableAgentRuntimeId) {
      return resolveMetadata({ agentId })
    },
    state(): RuntimeState {
      return JSON.parse(readFileSync(path.join(runtimeRoot, '.radius-provisioning.json'), 'utf8')) as RuntimeState
    },
  }
}

test('startup provisioning prefetches both runtimes and reuses their installed cache', async (t) => {
  const fixture = testProvisioner()
  t.after(() => rmSync(fixture.runtimeRoot, { recursive: true, force: true }))

  const first = await fixture.provisioner.provisionOnStartup()
  assert.deepEqual(first.map((status) => status.phase), ['ready', 'ready'])
  assert.deepEqual(fixture.downloads, { codex: 1, 'claude-code': 1, antigravity: 0 })
  assert.equal(fixture.state().agents.codex?.retention, 'prefetched')
  assert.equal(fixture.state().agents['claude-code']?.retention, 'prefetched')

  await fixture.provisioner.provisionOnStartup()
  assert.deepEqual(fixture.downloads, { codex: 1, 'claude-code': 1, antigravity: 0 })
})

test('Antigravity is installed only on explicit use', async (t) => {
  const fixture = testProvisioner()
  t.after(() => rmSync(fixture.runtimeRoot, { recursive: true, force: true }))

  await fixture.provisioner.provisionOnStartup()
  assert.equal(fixture.downloads.antigravity, 0)
  assert.equal(await fixture.provisioner.ensureForProvider('antigravity'), fixture.metadata('antigravity').executablePath)
  assert.equal(fixture.downloads.antigravity, 1)
  assert.equal(fixture.state().agents.antigravity?.retention, 'retained')
})
test('canceling the provisioning wait lets a retry use the in-progress download', { timeout: 5_000 }, async (t) => {
  const downloadStarted = Promise.withResolvers<void>()
  const finishDownload = Promise.withResolvers<void>()
  const fixture = testProvisioner(() => {
    downloadStarted.resolve()
    return finishDownload.promise
  })
  t.after(() => {
    finishDownload.resolve()
    rmSync(fixture.runtimeRoot, { recursive: true, force: true })
  })

  const controller = new AbortController()
  const canceled = fixture.provisioner.ensureForProvider('antigravity', controller.signal)
  await Promise.race([downloadStarted.promise, canceled])
  controller.abort()
  await assert.rejects(canceled, { name: 'AbortError' })

  const retry = fixture.provisioner.ensureForProvider('antigravity')
  finishDownload.resolve()
  assert.equal(await retry, fixture.metadata('antigravity').executablePath)
  assert.equal(fixture.downloads.antigravity, 1)
})

test('explicit provider use retains its runtime while Cursor remains a packaged no-op', async (t) => {
  const fixture = testProvisioner()
  t.after(() => rmSync(fixture.runtimeRoot, { recursive: true, force: true }))

  await fixture.provisioner.provisionOnStartup()
  assert.equal(await fixture.provisioner.ensureForProvider('cursor'), null)
  const codexExecutable = await fixture.provisioner.ensureForProvider('codex-bridge')
  assert.equal(codexExecutable, fixture.metadata('codex').executablePath)
  assert.equal(fixture.state().agents.codex?.retention, 'retained')

  fixture.setNow(90 * 24 * 60 * 60 * 1000)
  await fixture.provisioner.provisionOnStartup()
  assert.equal(existsSync(fixture.metadata('codex').installDirectory), true)
  assert.equal(fixture.state().agents.codex?.retention, 'retained')
})

test('unused prefetched runtimes age out once and stay evicted across app updates', async (t) => {
  const fixture = testProvisioner()
  t.after(() => rmSync(fixture.runtimeRoot, { recursive: true, force: true }))

  await fixture.provisioner.provisionOnStartup()
  fixture.setNow(31 * 24 * 60 * 60 * 1000)
  const expired = await fixture.provisioner.provisionOnStartup()
  assert.deepEqual(expired.map((status) => status.phase), ['evicted', 'evicted'])
  assert.equal(existsSync(fixture.metadata('codex').installDirectory), false)
  assert.equal(fixture.state().agents.codex?.retention, 'evicted')

  fixture.versions.codex = '2.0.0'
  const afterUpdate = await fixture.provisioner.provisionOnStartup()
  assert.equal(afterUpdate[0]?.phase, 'skipped')
  assert.equal(fixture.downloads.codex, 1)
  assert.equal(existsSync(fixture.metadata('codex').installDirectory), false)

  await fixture.provisioner.ensureForProvider('codex-bridge')
  assert.equal(fixture.downloads.codex, 2)
  assert.equal(fixture.state().agents.codex?.retention, 'retained')
})

test('runtime updates retain the current version plus one rollback version', async (t) => {
  const fixture = testProvisioner()
  t.after(() => rmSync(fixture.runtimeRoot, { recursive: true, force: true }))

  await fixture.provisioner.ensureForProvider('codex-bridge')
  const versionOne = fixture.metadata('codex').installDirectory
  fixture.versions.codex = '2.0.0'
  await fixture.provisioner.ensureForProvider('codex-bridge')
  const versionTwo = fixture.metadata('codex').installDirectory
  utimesSync(versionOne, new Date(1_000), new Date(1_000))
  utimesSync(versionTwo, new Date(2_000), new Date(2_000))

  fixture.versions.codex = '3.0.0'
  await fixture.provisioner.ensureForProvider('codex-bridge')
  const versionThree = fixture.metadata('codex').installDirectory

  assert.equal(existsSync(versionOne), false)
  assert.equal(existsSync(versionTwo), true)
  assert.equal(existsSync(versionThree), true)
})

