import assert from 'node:assert/strict'
import test from 'node:test'

import {
  classifySolCommandInstall,
  isSolOwnedCommandTarget,
} from '../../src/main/features/cli/command-line-tool-state.ts'

const installPath = '/usr/local/bin/sol'
const target = '/Applications/Radius.app/Contents/Resources/cli/sol'

test('classifies absent and current app launchers', () => {
  assert.deepEqual(classifySolCommandInstall({ entry: { kind: 'missing' }, installPath, target }), {
    kind: 'not-installed',
    installPath,
    target,
  })
  assert.deepEqual(classifySolCommandInstall({
    entry: { kind: 'symlink', target, linkTarget: target },
    installPath,
    target,
  }), {
    kind: 'installed',
    installPath,
    target,
    linkTarget: target,
  })
})

test('classifies stale Radius links as repairable and foreign commands as conflicts', () => {
  const stale = '/Applications/Radius Preview.app/Contents/Resources/cli/sol'
  const relativeStale = '../../../Applications/Radius Preview.app/Contents/Resources/cli/sol'
  assert.deepEqual(classifySolCommandInstall({
    entry: { kind: 'symlink', target: stale, linkTarget: relativeStale },
    installPath,
    target,
  }), {
    kind: 'repairable',
    installPath,
    target,
    existingTarget: stale,
    existingLinkTarget: relativeStale,
  })
  assert.deepEqual(classifySolCommandInstall({
    entry: { kind: 'missing' },
    installPath,
    resolvedCommand: '/opt/homebrew/bin/sol',
    target,
  }), {
    kind: 'conflict',
    installPath,
    target,
    existingCommand: '/opt/homebrew/bin/sol',
  })
  assert.equal(isSolOwnedCommandTarget('/tmp/sol'), false)
  assert.equal(isSolOwnedCommandTarget('/Applications/Evil.app/Contents/Resources/cli/sol'), false)
})
