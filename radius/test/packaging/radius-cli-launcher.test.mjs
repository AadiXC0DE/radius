import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const launcherSource = fileURLToPath(new URL('../../../packages/radius-cli/bin/radius-app', import.meta.url))

function makeFakeApplication(root) {
  const contents = join(root, 'Radius Test.app', 'Contents')
  const launcher = join(contents, 'Resources', 'cli', 'radius')
  const radiusNode = join(contents, 'Resources', 'cli', 'radius-node')
  const executable = join(contents, 'MacOS', 'Radius')
  mkdirSync(dirname(launcher), { recursive: true })
  mkdirSync(dirname(executable), { recursive: true })
  copyFileSync(launcherSource, launcher)
  chmodSync(launcher, 0o755)
  writeFileSync(radiusNode, '')
  writeFileSync(executable, [
    '#!/bin/sh',
    'printf "%s\\n" "$ELECTRON_RUN_AS_NODE|$RADIUS_CLI_DISTRIBUTION|$1|$2"',
  ].join('\n'))
  chmodSync(executable, 0o755)
  return { launcher, radiusNode }
}

function invoke(launcher, radiusNode) {
  const output = execFileSync(launcher, ['--version'], { encoding: 'utf8' }).trim()
  assert.equal(output, `1|app|${realpathSync(radiusNode)}|--version`)
}

test('the bundled launcher resolves direct and symlinked application paths', () => {
  const root = mkdtempSync(join(tmpdir(), 'radius launcher paths '))
  try {
    const { launcher, radiusNode } = makeFakeApplication(root)
    invoke(launcher, radiusNode)

    const absoluteLink = join(root, 'absolute-bin', 'radius')
    mkdirSync(dirname(absoluteLink), { recursive: true })
    symlinkSync(launcher, absoluteLink)
    invoke(absoluteLink, radiusNode)

    const relativeLink = join(root, 'relative-bin', 'radius')
    mkdirSync(dirname(relativeLink), { recursive: true })
    symlinkSync(relative(dirname(relativeLink), launcher), relativeLink)
    invoke(relativeLink, radiusNode)

    const chainRoot = join(root, 'chain with spaces')
    const firstLink = join(chainRoot, 'radius')
    const secondLink = join(chainRoot, 'radius-middle')
    mkdirSync(chainRoot, { recursive: true })
    symlinkSync('radius-middle', firstLink)
    symlinkSync(launcher, secondLink)
    invoke(firstLink, radiusNode)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
