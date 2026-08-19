import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  ensureAgentRuntimeExecutable,
  resolveAgentRuntimeInstallMetadata,
  resolveInstalledAgentRuntimeExecutable,
} from '../../src/main/lib/agent-runtime/binary-installer.ts'

function fixtureArchive() {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-agent-runtime-fixture-'))
  const packageRoot = path.join(root, 'source', 'package')
  const executablePath = path.join(packageRoot, 'bin', 'agent')
  const helperPath = path.join(packageRoot, 'bin', 'helper')
  mkdirSync(path.dirname(executablePath), { recursive: true })
  writeFileSync(executablePath, `#!/bin/sh\n${'# fixture\n'.repeat(200)}`)
  writeFileSync(helperPath, `#!/bin/sh\n${'# helper\n'.repeat(200)}`)
  chmodSync(executablePath, 0o755)
  chmodSync(helperPath, 0o755)
  const archivePath = path.join(root, 'runtime.tgz')
  execFileSync('/usr/bin/tar', ['-czf', archivePath, '-C', path.dirname(packageRoot), 'package'])
  const integrity = `sha512-${createHash('sha512').update(readFileSync(archivePath)).digest('base64')}`
  const executableIntegrity = `sha512-${createHash('sha512').update(readFileSync(executablePath)).digest('base64')}`
  const helperIntegrity = `sha512-${createHash('sha512').update(readFileSync(helperPath)).digest('base64')}`
  return { root, archivePath, integrity, executableIntegrity, helperIntegrity }
}

function writeManifest(
  root: string,
  integrity: string,
  executableIntegrity: string,
  helperIntegrity: string,
  executablePath = 'package/bin/agent',
): string {
  const manifestPath = path.join(root, 'manifest.yaml')
  writeFileSync(manifestPath, `schemaVersion: 1
agents:
  codex:
    version: "1.2.3"
    platforms:
      linux-x64:
        chmod: []
        download:
          url: https://registry.npmjs.org/@fixture/agent/-/agent-1.2.3.tgz
          integrity: ${integrity}
          executablePath: ${executablePath}
          fileIntegrities:
            package/bin/agent: ${executableIntegrity}
            package/bin/helper: ${helperIntegrity}
`)
  return manifestPath
}

test('agent runtime installer verifies integrity and atomically caches the executable', async () => {
  const fixture = fixtureArchive()
  const runtimeRoot = path.join(fixture.root, 'cache')
  const manifestPath = writeManifest(
    fixture.root,
    fixture.integrity,
    fixture.executableIntegrity,
    fixture.helperIntegrity,
  )
  let downloads = 0
  const fetchImpl: typeof fetch = async () => {
    downloads += 1
    return new Response(readFileSync(fixture.archivePath), { status: 200 })
  }
  const options = {
    agentId: 'codex' as const,
    platform: 'linux' as const,
    arch: 'x64',
    manifestPath,
    runtimeRoot,
    fetchImpl,
  }

  const executable = await ensureAgentRuntimeExecutable(options)
  assert.equal(existsSync(executable), true)
  assert.equal(await resolveInstalledAgentRuntimeExecutable(options), executable)
  assert.equal(await ensureAgentRuntimeExecutable(options), executable)
  assert.equal(downloads, 1)

  const installRoot = path.dirname(path.dirname(path.dirname(executable)))
  const marker = JSON.parse(readFileSync(path.join(installRoot, '.radius-runtime.json'), 'utf8'))
  assert.equal(marker.agentId, 'codex')
  assert.equal(marker.version, '1.2.3')
  assert.equal(marker.integrity, fixture.integrity)
})

test('agent runtime installer repairs tampered cached executables and helpers', async () => {
  const fixture = fixtureArchive()
  const runtimeRoot = path.join(fixture.root, 'cache')
  const manifestPath = writeManifest(
    fixture.root,
    fixture.integrity,
    fixture.executableIntegrity,
    fixture.helperIntegrity,
  )
  let downloads = 0
  const fetchImpl: typeof fetch = async () => {
    downloads += 1
    return new Response(readFileSync(fixture.archivePath), { status: 200 })
  }
  const options = {
    agentId: 'codex' as const,
    platform: 'linux' as const,
    arch: 'x64',
    manifestPath,
    runtimeRoot,
    fetchImpl,
  }

  const executable = await ensureAgentRuntimeExecutable(options)
  const installRoot = path.dirname(path.dirname(path.dirname(executable)))
  const helper = path.join(installRoot, 'package', 'bin', 'helper')

  writeFileSync(executable, `#!/bin/sh\n${'# replaced\n'.repeat(200)}`)
  chmodSync(executable, 0o755)
  assert.equal(await resolveInstalledAgentRuntimeExecutable(options), null)
  assert.equal(await ensureAgentRuntimeExecutable(options), executable)
  assert.equal(downloads, 2)

  writeFileSync(helper, `#!/bin/sh\n${'# modified helper\n'.repeat(200)}`)
  chmodSync(helper, 0o755)
  assert.equal(await resolveInstalledAgentRuntimeExecutable(options), null)
  assert.equal(await ensureAgentRuntimeExecutable(options), executable)
  assert.equal(downloads, 3)

  rmSync(executable)
  symlinkSync('/bin/sh', executable)
  assert.equal(await resolveInstalledAgentRuntimeExecutable(options), null)
  assert.equal(await ensureAgentRuntimeExecutable(options), executable)
  assert.equal(downloads, 4)
})

test('agent runtime installer fails closed when a tampered cache cannot be repaired', async () => {
  const fixture = fixtureArchive()
  const runtimeRoot = path.join(fixture.root, 'cache')
  const manifestPath = writeManifest(
    fixture.root,
    fixture.integrity,
    fixture.executableIntegrity,
    fixture.helperIntegrity,
  )
  const options = {
    agentId: 'codex' as const,
    platform: 'linux' as const,
    arch: 'x64',
    manifestPath,
    runtimeRoot,
    fetchImpl: async () => new Response(readFileSync(fixture.archivePath), { status: 200 }),
  }
  const executable = await ensureAgentRuntimeExecutable(options)
  writeFileSync(executable, 'truncated')

  assert.equal(await resolveInstalledAgentRuntimeExecutable(options), null)
  await assert.rejects(
    () => ensureAgentRuntimeExecutable({
      ...options,
      fetchImpl: async () => {
        throw new Error('offline')
      },
    }),
    /offline/,
  )
  assert.equal(await resolveInstalledAgentRuntimeExecutable(options), null)
})

test('agent runtime installer rejects an archive whose pinned integrity does not match', async () => {
  const fixture = fixtureArchive()
  const runtimeRoot = path.join(fixture.root, 'cache')
  const manifestPath = writeManifest(
    fixture.root,
    'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
    fixture.executableIntegrity,
    fixture.helperIntegrity,
  )

  await assert.rejects(
    () => ensureAgentRuntimeExecutable({
      agentId: 'codex',
      platform: 'linux',
      arch: 'x64',
      manifestPath,
      runtimeRoot,
      fetchImpl: async () => new Response(readFileSync(fixture.archivePath), { status: 200 }),
    }),
    /integrity mismatch/,
  )
  assert.equal(await resolveInstalledAgentRuntimeExecutable({
    agentId: 'codex',
    platform: 'linux',
    arch: 'x64',
    manifestPath,
    runtimeRoot,
  }), null)
})

test('agent runtime installer rejects executable paths outside the install directory', async () => {
  const fixture = fixtureArchive()
  const manifestPath = writeManifest(
    fixture.root,
    fixture.integrity,
    fixture.executableIntegrity,
    fixture.helperIntegrity,
    '../../agent',
  )
  await assert.rejects(
    () => resolveInstalledAgentRuntimeExecutable({
      agentId: 'codex',
      platform: 'linux',
      arch: 'x64',
      manifestPath,
      runtimeRoot: path.join(fixture.root, 'cache'),
    }),
    /must stay inside/,
  )
})

test('agent runtime installer immediately recovers a lock owned by a dead process', async () => {
  const fixture = fixtureArchive()
  const runtimeRoot = path.join(fixture.root, 'cache')
  const manifestPath = writeManifest(
    fixture.root,
    fixture.integrity,
    fixture.executableIntegrity,
    fixture.helperIntegrity,
  )
  const options = {
    agentId: 'codex' as const,
    platform: 'linux' as const,
    arch: 'x64',
    manifestPath,
    runtimeRoot,
    fetchImpl: async () => new Response(readFileSync(fixture.archivePath), { status: 200 }),
  }
  const metadata = resolveAgentRuntimeInstallMetadata(options)
  const lockPath = `${metadata.installDirectory}.lock`
  mkdirSync(lockPath, { recursive: true })
  writeFileSync(path.join(lockPath, '.radius-lock.json'), JSON.stringify({
    schemaVersion: 1,
    pid: 2_147_483_647,
  }))

  const startedAt = Date.now()
  assert.equal(await ensureAgentRuntimeExecutable(options), metadata.executablePath)
  assert.ok(Date.now() - startedAt < 5_000)
})
