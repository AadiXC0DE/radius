import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

import { resolveBundledClaudeCodePath } from '../../src/main/lib/claude-code/binary.ts'

for (const arch of ['arm64', 'x64']) {
  test(`packaged Claude resolution returns a physical executable (${arch})`, async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'radius-claude-binary-')))
    t.after(() => rm(root, { recursive: true, force: true }))
    const resourcesPath = join(root, 'Resources')
    const archive = join(resourcesPath, 'app.asar')
    const relativeBinary = join('node_modules', '@anthropic-ai', `claude-agent-sdk-darwin-${arch}`, 'claude')
    const virtualBinary = join(archive, relativeBinary)
    const physicalBinary = join(`${archive}.unpacked`, relativeBinary)
    // A directory fixture gives Node the same require.resolve result as Electron.
    // Both paths exist, just as Electron's ASAR-aware existsSync reports in an app.
    for (const file of [virtualBinary, physicalBinary]) {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, 'native executable fixture')
    }
    const runtime = {
      resourcesPath, cwd: root, platform: 'darwin' as const, arch,
      moduleUrl: pathToFileURL(join(archive, 'out', 'main', 'index.js')).href,
    }
    assert.equal(resolveBundledClaudeCodePath(runtime), physicalBinary)
    await rm(physicalBinary)
    assert.equal(resolveBundledClaudeCodePath(runtime), null, 'never return an unlaunchable virtual executable')
  })
}

test('development package and staged Claude resolution remain usable', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'radius-claude-dev-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const binary = join(root, 'node_modules', '@anthropic-ai', 'claude-agent-sdk-darwin-arm64', 'claude')
  await mkdir(dirname(binary), { recursive: true })
  await writeFile(binary, 'native executable fixture')
  const runtime = {
    resourcesPath: join(root, 'resources'), cwd: root, platform: 'darwin' as const, arch: 'arm64',
    moduleUrl: pathToFileURL(join(root, 'index.js')).href,
  }
  assert.equal(resolveBundledClaudeCodePath(runtime), binary)
  const staged = join(root, 'resources', 'claude-code', 'darwin-arm64', 'claude')
  await mkdir(dirname(staged), { recursive: true })
  await writeFile(staged, 'staged executable fixture')
  assert.equal(resolveBundledClaudeCodePath(runtime), staged)
})
