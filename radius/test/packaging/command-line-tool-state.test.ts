import assert from 'node:assert/strict'
import test from 'node:test'

import {
  classifyRadiusCommandInstall,
  isRadiusOwnedCommandTarget,
  probeRadiusCommandVersion,
  RADIUS_COMMAND_PROBE_TIMEOUT_MS,
} from '../../src/main/features/cli/command-line-tool-state.ts'

const installPath = '/Users/example/.local/bin/radius'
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
    probe: { kind: 'working', version: '1.2.3' },
    resolvedCommand: installPath,
    target,
  }), {
    kind: 'installed',
    installPath,
    target,
    linkTarget: target,
    resolvedCommand: installPath,
    version: '1.2.3',
  })
  assert.deepEqual(classifyRadiusCommandInstall({
    entry: { kind: 'missing' },
    installPath,
    resolvedCommand: '/usr/local/bin/radius',
    target,
  }), {
    kind: 'not-installed',
    installPath,
    target,
  })
})

test('requires the installed launcher to execute and match shell resolution', () => {
  assert.deepEqual(classifyRadiusCommandInstall({
    entry: { kind: 'symlink', target, linkTarget: target },
    installPath,
    probe: { kind: 'failed', message: 'bad application path' },
    resolvedCommand: installPath,
    target,
  }), {
    kind: 'damaged',
    installPath,
    target,
    linkTarget: target,
    message: 'bad application path',
  })

  assert.deepEqual(classifyRadiusCommandInstall({
    entry: { kind: 'symlink', target, linkTarget: target },
    installPath,
    probe: { kind: 'working', version: '1.2.3' },
    target,
  }), {
    kind: 'not-on-path',
    installPath,
    target,
    linkTarget: target,
    version: '1.2.3',
  })

  assert.deepEqual(classifyRadiusCommandInstall({
    entry: { kind: 'symlink', target, linkTarget: target },
    installPath,
    probe: { kind: 'working', version: '1.2.3' },
    resolvedCommand: '/opt/homebrew/bin/radius',
    target,
  }), {
    kind: 'shadowed',
    installPath,
    target,
    linkTarget: target,
    existingCommand: '/opt/homebrew/bin/radius',
    version: '1.2.3',
  })
})

test('classifies stale Radius links as repairable and preserves foreign managed-path entries', () => {
  const stale = '/Users/example/Downloads/Radius.app/Contents/Resources/cli/radius'
  const relativeStale = '../../../Users/example/Downloads/Radius.app/Contents/Resources/cli/radius'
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
    kind: 'not-installed',
    installPath,
    target,
  })
  assert.deepEqual(classifyRadiusCommandInstall({
    entry: { kind: 'other' },
    installPath,
    resolvedCommand: installPath,
    target,
  }), {
    kind: 'conflict',
    installPath,
    target,
    existingCommand: installPath,
  })
  assert.equal(isRadiusOwnedCommandTarget('/tmp/radius'), false)
  assert.equal(isRadiusOwnedCommandTarget('/Applications/Radius Preview.app/Contents/Resources/cli/radius'), false)
  assert.equal(isRadiusOwnedCommandTarget('/Applications/Evil.app/Contents/Resources/cli/radius'), false)
  assert.equal(isRadiusOwnedCommandTarget('/Users/example/inspector/packages/radius-cli/dist/radius'), false)
  assert.equal(isRadiusOwnedCommandTarget('/Users/example/packages/not-radius-cli/dist/radius'), false)

  assert.deepEqual(classifyRadiusCommandInstall({
    entry: {
      kind: 'symlink',
      target: '/Users/example/old-worktree/packages/radius-cli/dist/radius',
      linkTarget: '/Users/example/old-worktree/packages/radius-cli/dist/radius',
    },
    entryTargetIsRadiusOwned: true,
    installPath,
    target: '/Users/example/current-worktree/packages/radius-cli/dist/radius',
  }), {
    kind: 'repairable',
    installPath,
    target: '/Users/example/current-worktree/packages/radius-cli/dist/radius',
    existingTarget: '/Users/example/old-worktree/packages/radius-cli/dist/radius',
    existingLinkTarget: '/Users/example/old-worktree/packages/radius-cli/dist/radius',
  })
})

test('validates bundled versions and reports command timeouts', () => {
  assert.deepEqual(probeRadiusCommandVersion('1.2.3', () => '1.2.3\n'), {
    kind: 'working',
    version: '1.2.3',
  })
  assert.deepEqual(probeRadiusCommandVersion('1.2.3', () => '1.2.4'), {
    kind: 'failed',
    message: 'The Radius command reported version "1.2.4", expected 1.2.3.',
  })
  assert.deepEqual(probeRadiusCommandVersion('1.2.3', () => {
    throw new Error(`Command timed out after ${RADIUS_COMMAND_PROBE_TIMEOUT_MS}ms`)
  }), {
    kind: 'failed',
    message: `Command timed out after ${RADIUS_COMMAND_PROBE_TIMEOUT_MS}ms`,
  })
})
