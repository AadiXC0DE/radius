import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../../..')
const controller = join(repoRoot, 'scripts/electron-lanes.mjs')

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

test('reconciliation discovers Git lanes, repairs the pointer, and emits clean JSON', () => {
  const root = mkdtempSync(join(tmpdir(), 'electron-lane-reconcile-'))
  try {
    const origin = join(root, 'origin.git')
    const seed = join(root, 'seed')
    const stable = join(root, 'stable-local')
    const features = join(root, 'features')
    const feature = join(features, 'feature--example')
    const current = join(root, 'electron-current')
    const fakeIde = join(root, 'fake-ide.sh')
    const ideCapture = join(root, 'opened-path.txt')

    mkdirSync(seed, { recursive: true })
    git(root, 'init', '--bare', origin)
    git(seed, 'init')
    git(seed, 'config', 'user.name', 'Electron Lane Test')
    git(seed, 'config', 'user.email', 'electron-lane-test@example.com')
    writeFileSync(join(seed, 'README.md'), 'stable\n')
    git(seed, 'add', 'README.md')
    git(seed, 'commit', '-m', 'stable')
    git(seed, 'branch', '-M', 'stable')
    git(seed, 'remote', 'add', 'origin', origin)
    git(seed, 'push', '-u', 'origin', 'stable')

    mkdirSync(join(stable, 'src'), { recursive: true })
    git(join(stable, 'src'), 'clone', '--branch', 'stable', origin, 'electron')
    git(join(stable, 'src', 'electron'), 'switch', '-c', 'stable-local')

    mkdirSync(join(feature, 'src'), { recursive: true })
    git(join(feature, 'src'), 'clone', '--branch', 'stable', origin, 'electron')
    git(join(feature, 'src', 'electron'), 'switch', '-c', 'feature/example')

    writeFileSync(fakeIde, '#!/bin/sh\nprintf "%s" "$1" > "$ELECTRON_IDE_CAPTURE"\n')
    chmodSync(fakeIde, 0o755)

    symlinkSync(join(root, 'missing-lane'), current)
    const env = {
      ...process.env,
      ELECTRON_CURRENT_LINK: current,
      ELECTRON_FEATURE_LANES_ROOT: features,
      ELECTRON_FEATURE_WORKSPACES_ROOT: join(root, 'workspace-features'),
      ELECTRON_LANES_ROOT: root,
      ELECTRON_STABLE_ROOT: stable,
      ELECTRON_STABLE_WORKSPACE_ROOT: join(root, 'workspace-stable'),
      ELECTRON_WORKSPACES_ROOT: join(root, 'workspaces'),
      ELECTRON_IDE_CAPTURE: ideCapture,
      ELECTRON_LANE_IDE: fakeIde,
      EDITOR: '/bin/false',
      FORMAT: 'json',
      INSPECTOR_WORKSPACE_REPO_ROOT: stable,
      NO_COLOR: '1',
      VISUAL: '/bin/false',
    }
    const output = execFileSync(process.execPath, [controller, 'status'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const state = JSON.parse(output)
    assert.equal(state.pointer.valid, true)
    assert.match(state.pointer.repaired, /Repaired/)
    assert.equal(resolve(readlinkSync(current)), resolve(stable))
    assert.deepEqual(state.lanes.map((lane: { label: string }) => lane.label), ['stable', 'feature/example'])
    assert.equal(state.lanes[0].freshness, 'missing')
    assert.equal(state.lanes[1].status, 'Legacy · merged')
    assert.equal(state.lanes[1].legacy, true)
    assert.equal(state.lanes[1].safeToRemove, true)
    assert.match(state.lanes[1].sourceFingerprint, /^v2:[0-9a-f]{40,64}$/)
    assert.equal(realpathSync(state.lanes[1].gitWorktree), realpathSync(join(feature, 'src', 'electron')))
    assert.ok(state.lanes[1].gitDir)

    const sourcePath = execFileSync(process.execPath, [controller, 'path', 'feature/example'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
    assert.equal(sourcePath, realpathSync(join(feature, 'src', 'electron')))
    execFileSync(process.execPath, [controller, 'open', 'feature/example'], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assert.equal(readFileSync(ideCapture, 'utf8'), realpathSync(join(feature, 'src', 'electron')))

    git(join(feature, 'src', 'electron'), 'config', 'user.name', 'Electron Lane Test')
    git(join(feature, 'src', 'electron'), 'config', 'user.email', 'electron-lane-test@example.com')
    writeFileSync(join(feature, 'src', 'electron', 'feature.txt'), 'feature work\n')
    git(join(feature, 'src', 'electron'), 'add', 'feature.txt')
    git(join(feature, 'src', 'electron'), 'commit', '-m', 'feature work')
    writeFileSync(join(seed, 'README.md'), 'new stable\n')
    git(seed, 'add', 'README.md')
    git(seed, 'commit', '-m', 'advance stable')
    git(seed, 'push', 'origin', 'stable')
    execFileSync(process.execPath, [controller, 'sync'], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assert.equal(
      git(join(stable, 'src', 'electron'), 'rev-parse', 'HEAD'),
      git(seed, 'rev-parse', 'HEAD'),
    )
    const synced = JSON.parse(execFileSync(process.execPath, [controller, 'status'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }))
    assert.equal(synced.lanes[1].lifecycle, 'behind-stable')

    const out = join(stable, 'src', 'out', 'TestingSisoLocal')
    const binary = join(out, 'Electron.app', 'Contents', 'MacOS', 'Electron')
    mkdirSync(join(binary, '..'), { recursive: true })
    writeFileSync(binary, '#!/bin/sh\necho v-test\n')
    chmodSync(binary, 0o755)
    writeFileSync(join(out, 'args.gn'), 'use_siso = true\n')
    const unverified = JSON.parse(execFileSync(process.execPath, [controller, 'status'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }))
    assert.equal(unverified.lanes[0].freshness, 'unverified')
    assert.equal(unverified.lanes[0].buildReason, 'receipt-missing')

    execFileSync(process.execPath, [controller, 'record-build', current], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const receipt = JSON.parse(readFileSync(join(out, 'build-receipt.json'), 'utf8'))
    assert.equal(receipt.worktreeRoot, realpathSync(stable))
    assert.equal(receipt.binary.path, realpathSync(binary))
    const ready = JSON.parse(execFileSync(process.execPath, [controller, 'status'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }))
    assert.equal(ready.lanes[0].status, 'Legacy · ready')
    assert.equal(ready.lanes[0].buildReason, 'receipt-matches')

    receipt.worktreeRoot = realpathSync(feature)
    writeFileSync(join(out, 'build-receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`)
    const mismatched = JSON.parse(execFileSync(process.execPath, [controller, 'status'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }))
    assert.equal(mismatched.lanes[0].status, 'Legacy · needs attention')
    assert.equal(mismatched.lanes[0].buildReason, 'receipt-worktree-mismatch')
    receipt.worktreeRoot = realpathSync(stable)

    receipt.schemaVersion = 1
    writeFileSync(join(out, 'build-receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`)
    const oldSchema = JSON.parse(execFileSync(process.execPath, [controller, 'status'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }))
    assert.equal(oldSchema.lanes[0].status, 'Legacy · needs attention')
    assert.equal(oldSchema.lanes[0].buildReason, 'receipt-schema-mismatch')
    receipt.schemaVersion = 2
    writeFileSync(join(out, 'build-receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`)

    writeFileSync(join(stable, 'src', 'electron', 'README.md'), 'dirty source\n')
    const stale = JSON.parse(execFileSync(process.execPath, [controller, 'status'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }))
    assert.equal(stale.lanes[0].status, 'Legacy · dirty')
    assert.equal(stale.lanes[0].buildReason, 'source-changed')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
