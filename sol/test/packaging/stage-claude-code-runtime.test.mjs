import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const testDir = path.dirname(fileURLToPath(import.meta.url))
const solRoot = path.resolve(testDir, '../..')
const scriptPath = path.join(solRoot, 'scripts', 'stage-claude-code-runtime.mjs')
const manifestPath = path.join(solRoot, 'resources', 'agent-binaries.yaml')
const claudeCodeVersion = '0.3.197'

test('agent binary manifest pins Claude Code consistently with package.json', () => {
  const manifest = YAML.parse(readFileSync(manifestPath, 'utf8'))
  const claudeCode = manifest.agents['claude-code']
  const packageJson = JSON.parse(readFileSync(path.join(solRoot, 'package.json'), 'utf8'))

  assert.equal(claudeCode.package, '@anthropic-ai/claude-agent-sdk')
  assert.equal(claudeCode.version, claudeCodeVersion)
  assert.equal(claudeCode.outputResource, 'claude-code')
  assert.equal(
    packageJson.dependencies[claudeCode.package] ?? packageJson.devDependencies[claudeCode.package],
    `^${claudeCodeVersion}`,
  )
  assert.match(packageJson.scripts.predev, /pnpm stage:claude-code-runtime/)
  assert.match(packageJson.scripts.build, /pnpm stage:claude-code-runtime/)

  for (const [target, platform] of Object.entries(claudeCode.platforms)) {
    assert.equal(platform.package, `@anthropic-ai/claude-agent-sdk-${target}`)
    assert.equal(platform.slug, target)
    assert.match(platform.binaryPath, /^claude(\.exe)?$/)
  }
})

test('electron-builder bundles the staged claude-code resources', () => {
  const builder = readFileSync(path.join(solRoot, 'electron-builder.yml'), 'utf8')
  assert.match(builder, /from:\s*resources\/claude-code/)
  assert.match(builder, /to:\s*claude-code/)
})

test('stages the pinned native Claude Code binary for the host architecture', () => {
  const output = execFileSync(process.execPath, [scriptPath], { encoding: 'utf8' })
  assert.match(output, /Staged @anthropic-ai\/claude-agent-sdk 0\.3\.197 for/)

  const target = `${process.platform}-${process.arch}`
  const binaryName = process.platform === 'win32' ? 'claude.exe' : 'claude'
  const stagedBinary = path.join(solRoot, 'resources', 'claude-code', target, binaryName)
  const stat = statSync(stagedBinary)
  assert.ok(stat.isFile())
  assert.ok(stat.size > 1024)
  if (process.platform !== 'win32') {
    assert.notEqual(stat.mode & 0o111, 0)
  }
})
