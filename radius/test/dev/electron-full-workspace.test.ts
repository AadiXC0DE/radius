import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../../..')
const controller = join(repoRoot, 'scripts/electron-lanes.mjs')

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_ALLOW_PROTOCOL: 'file' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function configure(cwd: string) {
  git(cwd, 'config', 'user.name', 'Electron Workspace Test')
  git(cwd, 'config', 'user.email', 'electron-workspace-test@example.com')
}

function commitAll(cwd: string, message: string) {
  git(cwd, 'add', '-A')
  git(cwd, 'commit', '-m', message)
}

function seedCopiedBuildState(out: string) {
  mkdirSync(join(out, 'gen', 'example'), { recursive: true })
  for (const entry of [
    'build.ninja',
    'build.ninja.d',
    '.siso_failed_targets',
    '.siso_fs_state',
    '.siso_fs_state.0',
    '.siso_lock',
  ]) {
    writeFileSync(join(out, entry), '')
  }
  writeFileSync(join(out, '.ninja_log'), 'ninja history\n')
  writeFileSync(join(out, '.siso_deps'), 'siso deps\n')
  writeFileSync(join(out, 'gen', 'example', 'tsconfig_build_ts.json'), '{}\n')
}

function assertCopiedBuildStateInvalidated(out: string) {
  assert.equal(readFileSync(join(out, '.ninja_log'), 'utf8'), 'ninja history\n')
  assert.equal(readFileSync(join(out, '.siso_deps'), 'utf8'), 'siso deps\n')
  assert.equal(existsSync(join(out, 'build.ninja')), false)
  assert.equal(existsSync(join(out, 'build.ninja.d')), false)
  assert.equal(existsSync(join(out, '.siso_failed_targets')), false)
  assert.equal(existsSync(join(out, '.siso_fs_state')), false)
  assert.equal(existsSync(join(out, '.siso_fs_state.0')), false)
  assert.equal(existsSync(join(out, '.siso_lock')), false)
  assert.equal(existsSync(join(out, 'gen', 'example', 'tsconfig_build_ts.json')), false)
}

function assertCopiedBuildStatePresent(out: string) {
  for (const entry of [
    'build.ninja',
    'build.ninja.d',
    '.ninja_log',
    '.siso_deps',
    '.siso_failed_targets',
    '.siso_fs_state',
    '.siso_fs_state.0',
    '.siso_lock',
    join('gen', 'example', 'tsconfig_build_ts.json'),
  ]) {
    assert.equal(existsSync(join(out, entry)), true, `${entry} should be preserved after the cleanup receipt exists`)
  }
}

test('a feature workspace owns matching Inspector, electron-dev, and Electron fork worktrees', () => {
  const root = mkdtempSync(join(tmpdir(), 'electron-full-workspace-'))
  const forkOrigin = join(root, 'fork-origin.git')
  const forkSeed = join(root, 'fork-seed')
  const electronDevOrigin = join(root, 'electron-dev-origin.git')
  const electronDevSeed = join(root, 'electron-dev-seed')
  const inspectorOrigin = join(root, 'inspector-origin.git')
  const inspectorSeed = join(root, 'inspector-seed')
  const legacyStable = join(root, 'legacy-stable')
  const workspaces = join(root, 'workspaces')
  const stableWorkspace = join(workspaces, 'stable')
  const featureWorkspaces = join(workspaces, 'features')
  const featureWorkspace = join(featureWorkspaces, 'feature--example')
  const adoptedWorkspace = join(root, 'preexisting-inspector-worktree')
  const current = join(root, 'electron-current')
  const launchCapture = join(root, 'launch-cwd.txt')

  try {
    git(root, 'init', '--bare', forkOrigin)
    git(root, 'init', forkSeed)
    configure(forkSeed)
    writeFileSync(join(forkSeed, 'README.md'), 'fork stable\n')
    commitAll(forkSeed, 'fork stable')
    git(forkSeed, 'branch', '-M', 'stable')
    git(forkSeed, 'remote', 'add', 'origin', forkOrigin)
    git(forkSeed, 'push', '-u', 'origin', 'stable')
    git(forkOrigin, 'symbolic-ref', 'HEAD', 'refs/heads/stable')

    git(root, 'init', '--bare', electronDevOrigin)
    git(root, 'init', electronDevSeed)
    configure(electronDevSeed)
    mkdirSync(join(electronDevSeed, 'script'), { recursive: true })
    writeFileSync(join(electronDevSeed, '.gitignore'), '/src/\n/.electron-build/\n')
    writeFileSync(join(electronDevSeed, 'script', 'setup-worktree-build-root.sh'), `#!/bin/sh
set -eu
mkdir -p src/out/TestingSisoLocal/gen/example .electron-build/configs
if [ ! -d src/electron/.git ]; then git clone --branch stable "$TEST_FORK_ORIGIN" src/electron; fi
printf '{"gen":{"out":"TestingSisoLocal","args":["use_siso = true"]}}\n' > .electron-build/configs/evm.v40-fork-local.json
printf 'ninja history\n' > src/out/TestingSisoLocal/.ninja_log
printf 'siso deps\n' > src/out/TestingSisoLocal/.siso_deps
touch src/out/TestingSisoLocal/build.ninja
touch src/out/TestingSisoLocal/build.ninja.d
touch src/out/TestingSisoLocal/.siso_failed_targets
touch src/out/TestingSisoLocal/.siso_fs_state
touch src/out/TestingSisoLocal/.siso_fs_state.0
touch src/out/TestingSisoLocal/.siso_lock
printf '{}\n' > src/out/TestingSisoLocal/gen/example/tsconfig_build_ts.json
`)
    chmodSync(join(electronDevSeed, 'script', 'setup-worktree-build-root.sh'), 0o755)
    commitAll(electronDevSeed, 'electron dev seed')
    git(electronDevSeed, 'branch', '-M', 'main')
    git(electronDevSeed, 'remote', 'add', 'origin', electronDevOrigin)
    git(electronDevSeed, 'push', '-u', 'origin', 'main')
    git(electronDevOrigin, 'symbolic-ref', 'HEAD', 'refs/heads/main')
    const pinnedElectronDev = git(electronDevSeed, 'rev-parse', 'HEAD')

    git(root, 'init', '--bare', inspectorOrigin)
    git(root, 'init', inspectorSeed)
    configure(inspectorSeed)
    writeFileSync(join(inspectorSeed, 'package.json'), '{"private":true}\n')
    writeFileSync(join(inspectorSeed, '.gitignore'), '.worktree-slot\n.setup-complete\n.electron-workspace/\nnode_modules/\n')
    writeFileSync(join(inspectorSeed, 'Makefile'), 'dev-radius:\n\t@pwd > "$${TEST_LAUNCH_CAPTURE}"\nsetup-conductor:\n\t@mkdir -p node_modules radius/node_modules/.bin\n\t@touch radius/node_modules/.bin/electron-vite .setup-complete\n')
    mkdirSync(join(inspectorSeed, 'radius'), { recursive: true })
    writeFileSync(join(inspectorSeed, 'radius', 'package.json'), '{"private":true}\n')
    git(inspectorSeed, '-c', 'protocol.file.allow=always', 'submodule', 'add', electronDevOrigin, 'electron-dev')
    commitAll(inspectorSeed, 'inspector seed with pinned electron-dev')
    git(inspectorSeed, 'branch', '-M', 'main')
    git(inspectorSeed, 'remote', 'add', 'origin', inspectorOrigin)
    git(inspectorSeed, 'push', '-u', 'origin', 'main')
    git(inspectorOrigin, 'symbolic-ref', 'HEAD', 'refs/heads/main')

    git(root, 'clone', '--branch', 'main', electronDevOrigin, legacyStable)
    mkdirSync(join(legacyStable, 'src'), { recursive: true })
    git(join(legacyStable, 'src'), 'clone', '--branch', 'stable', forkOrigin, 'electron')
    git(join(legacyStable, 'src', 'electron'), 'switch', '-c', 'stable-local')

    const env = {
      ...process.env,
      ELECTRON_CURRENT_LINK: current,
      ELECTRON_FEATURE_LANES_ROOT: join(root, 'legacy-features'),
      ELECTRON_FEATURE_WORKSPACES_ROOT: featureWorkspaces,
      ELECTRON_LANE_MIN_FREE_GIB: '0',
      ELECTRON_LANES_ROOT: join(root, 'legacy-lanes'),
      ELECTRON_STABLE_ROOT: legacyStable,
      ELECTRON_STABLE_WORKSPACE_ROOT: stableWorkspace,
      ELECTRON_WORKSPACES_ROOT: workspaces,
      FORMAT: 'json',
      GIT_ALLOW_PROTOCOL: 'file',
      INSPECTOR_WORKSPACE_REPO_ROOT: inspectorSeed,
      NO_COLOR: '1',
      TEST_FORK_ORIGIN: forkOrigin,
      TEST_LAUNCH_CAPTURE: launchCapture,
    }

    execFileSync(process.execPath, [controller, 'create', 'feature/example'], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    assert.equal(realpathSync(current), realpathSync(featureWorkspace))
    assert.equal(git(featureWorkspace, 'branch', '--show-current'), 'feature/example')
    assert.equal(git(join(featureWorkspace, 'electron-dev'), 'branch', '--show-current'), 'feature/example')
    assert.equal(git(join(featureWorkspace, 'electron-dev', 'src', 'electron'), 'branch', '--show-current'), 'feature/example')
    assert.throws(() => git(join(featureWorkspace, 'electron-dev', 'src', 'electron'), 'rev-parse', '--abbrev-ref', '@{u}'))
    assert.equal(git(join(featureWorkspace, 'electron-dev'), 'rev-parse', 'HEAD'), pinnedElectronDev)
    assert.ok(Number(readFileSync(join(featureWorkspace, '.worktree-slot'), 'utf8').trim()) > 0)
    assert.equal(existsSync(join(featureWorkspace, '.setup-complete')), true)
    const featureOut = join(featureWorkspace, 'electron-dev', 'src', 'out', 'TestingSisoLocal')
    const featureCleanupReceipt = join(featureWorkspace, 'electron-dev', '.electron-build', 'copied-build-state-v1')
    assertCopiedBuildStateInvalidated(featureOut)
    assert.equal(existsSync(featureCleanupReceipt), true)

    seedCopiedBuildState(featureOut)
    execFileSync(process.execPath, [controller, 'create', 'feature/example'], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assertCopiedBuildStatePresent(featureOut)

    rmSync(featureCleanupReceipt)
    execFileSync(process.execPath, [controller, 'create', 'feature/example'], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assertCopiedBuildStateInvalidated(featureOut)
    assert.equal(existsSync(featureCleanupReceipt), true)

    const featureElectronDev = join(featureWorkspace, 'electron-dev')
    rmSync(join(featureElectronDev, 'src'), { recursive: true, force: true })
    execFileSync('bash', [join(featureElectronDev, 'script', 'setup-worktree-build-root.sh')], {
      cwd: featureElectronDev,
      env: { ...env, ELECTRON_FORK_SOURCE_ROOT: legacyStable },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assert.equal(existsSync(featureCleanupReceipt), true)
    assert.equal(existsSync(join(featureOut, '.siso_fs_state')), true)
    execFileSync(process.execPath, [controller, 'create', 'feature/example'], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assertCopiedBuildStateInvalidated(featureOut)
    assert.equal(existsSync(featureCleanupReceipt), true)

    const state = JSON.parse(execFileSync(process.execPath, [controller, 'status'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }))
    const feature = state.lanes.find((lane: { label: string }) => lane.label === 'feature/example')
    assert.equal(feature.legacy, false)
    assert.equal(feature.inspector.branch, 'feature/example')
    assert.equal(feature.electronDev.branch, 'feature/example')
    assert.equal(feature.electron.branch, 'feature/example')
    assert.equal(feature.sameBranch, true)
    assert.equal(feature.setup.ready, true, JSON.stringify(feature.setup, null, 2))
    assert.equal(feature.safeToRemove, true)

    const workspaceOutput = execFileSync(process.execPath, [controller, 'workspace-path', 'feature/example'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
    assert.equal(workspaceOutput, realpathSync(featureWorkspace))

    writeFileSync(join(featureWorkspace, 'workspace-dirty.txt'), 'dirty\n')
    const dirtyState = JSON.parse(execFileSync(process.execPath, [controller, 'status'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }))
    const dirtyFeature = dirtyState.lanes.find((lane: { label: string }) => lane.label === 'feature/example')
    assert.equal(dirtyFeature.status, 'Workspace dirty')
    assert.equal(dirtyFeature.safeToRemove, false)
    rmSync(join(featureWorkspace, 'workspace-dirty.txt'))

    const out = featureOut
    const binary = join(out, 'Electron.app', 'Contents', 'MacOS', 'Electron')
    mkdirSync(join(binary, '..'), { recursive: true })
    writeFileSync(binary, '#!/bin/sh\necho v-test\n')
    chmodSync(binary, 0o755)
    writeFileSync(join(out, 'args.gn'), 'use_siso = true\n')
    execFileSync(process.execPath, [controller, 'record-build', featureWorkspace], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    rmSync(featureCleanupReceipt)
    seedCopiedBuildState(featureOut)
    execFileSync(process.execPath, [controller, 'run', 'feature/example'], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assertCopiedBuildStateInvalidated(featureOut)
    assert.equal(existsSync(featureCleanupReceipt), true)
    assert.equal(realpathSync(readFileSync(launchCapture, 'utf8').trim()), realpathSync(featureWorkspace))

    execFileSync(process.execPath, [controller, 'prune', 'feature/example'], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assert.equal(existsSync(featureWorkspace), false)
    assert.throws(() => git(inspectorSeed, 'show-ref', '--verify', 'refs/heads/feature/example'))

    git(inspectorSeed, 'worktree', 'add', '-b', 'feature/adopted', adoptedWorkspace, 'origin/main')
    git(adoptedWorkspace, '-c', 'protocol.file.allow=always', 'submodule', 'update', '--init', '--', 'electron-dev')
    const adoptedElectronDev = join(adoptedWorkspace, 'electron-dev')
    execFileSync('bash', [join(adoptedElectronDev, 'script', 'setup-worktree-build-root.sh')], {
      cwd: adoptedElectronDev,
      env: { ...env, ELECTRON_FORK_SOURCE_ROOT: legacyStable },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const adoptedOut = join(adoptedElectronDev, 'src', 'out', 'TestingSisoLocal')
    assert.equal(existsSync(join(adoptedOut, '.siso_fs_state')), true)
    execFileSync(process.execPath, [controller, 'create', 'feature/adopted'], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assert.equal(git(adoptedWorkspace, 'branch', '--show-current'), 'feature/adopted')
    assert.equal(git(adoptedElectronDev, 'branch', '--show-current'), 'feature/adopted')
    assertCopiedBuildStateInvalidated(adoptedOut)
    assert.equal(existsSync(join(adoptedElectronDev, '.electron-build', 'copied-build-state-v1')), true)
    assert.equal(execFileSync(process.execPath, [controller, 'workspace-path', 'feature/adopted'], {
      cwd: repoRoot,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim(), realpathSync(adoptedWorkspace))
    execFileSync(process.execPath, [controller, 'prune', 'feature/adopted'], {
      cwd: repoRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assert.throws(() => git(inspectorSeed, 'show-ref', '--verify', 'refs/heads/feature/adopted'))
  } finally {
    try {
      if (existsSync(stableWorkspace)) git(inspectorSeed, 'worktree', 'remove', '--force', stableWorkspace)
    } catch {
      // Best-effort fixture cleanup; the temporary root is removed below.
    }
    rmSync(root, { recursive: true, force: true })
  }
})
