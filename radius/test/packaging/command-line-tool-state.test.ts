import assert from 'node:assert/strict'
import test from 'node:test'

import {
  classifyRadiusCommandInstall,
  isRadiusOwnedCommandTarget,
} from '../../src/main/features/cli/command-line-tool-state.ts'

const installPath = '/usr/local/bin/radius'
const target = '/Applications/Radius.app/Contents/Resources/cli/radius'

test('classifies absent and current app launchers', () => {
  assert.deepEqual(classifyRadiusCommandInstall({ entry: { kind: 'missing' }, installPath, target }), {
    kind: 'not-installed',
    installPath,
    target,
  })
  assert.deepEqual(classifyRadiusCommandInstall({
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
  const stale = '/Applications/Radius Preview.app/Contents/Resources/cli/radius'
  const relativeStale = '../../../Applications/Radius Preview.app/Contents/Resources/cli/radius'
  assert.deepEqual(classifyRadiusCommandInstall({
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
  assert.deepEqual(classifyRadiusCommandInstall({
    entry: { kind: 'missing' },
    installPath,
    resolvedCommand: '/opt/homebrew/bin/radius',
    target,
  }), {
    kind: 'conflict',
    installPath,
    target,
    existingCommand: '/opt/homebrew/bin/radius',
  })
  assert.equal(isRadiusOwnedCommandTarget('/tmp/radius'), false)
  assert.equal(isRadiusOwnedCommandTarget('/Applications/Evil.app/Contents/Resources/cli/radius'), false)
})
