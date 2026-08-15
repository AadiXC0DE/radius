import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const testDir = path.dirname(fileURLToPath(import.meta.url))
const scriptPath = path.resolve(testDir, '../../scripts/stage-sol-cli-runtime.mjs')

test('stages a version-matched workspace CLI with executable app launcher', () => {
  const fixture = createFixture('0.1.62', '0.1.62')
  const output = execFileSync(process.execPath, [
    scriptPath,
    '--source',
    'workspace',
    '--project-root',
    fixture.projectRoot,
    '--repo-root',
    fixture.repoRoot,
  ], { encoding: 'utf8' })

  const staged = path.join(fixture.projectRoot, 'resources', 'sol-cli')
  assert.match(output, /Staged @sandbox-technologies\/sol-cli@0\.1\.62 from workspace/)
  assert.match(readFileSync(path.join(staged, 'sol-node'), 'utf8'), /fake CLI/)
  assert.notEqual(statSync(path.join(staged, 'sol')).mode & 0o111, 0)
  assert.deepEqual(JSON.parse(readFileSync(path.join(staged, 'metadata.json'), 'utf8')), {
    package: '@sandbox-technologies/sol-cli',
    version: '0.1.62',
    source: 'workspace',
  })
})

test('rejects a workspace CLI that differs from the exact app pin', () => {
  const fixture = createFixture('0.1.62', '0.1.61')
  const result = spawnSync(process.execPath, [
    scriptPath,
    '--source=workspace',
    `--project-root=${fixture.projectRoot}`,
    `--repo-root=${fixture.repoRoot}`,
  ], { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /workspace package is version 0\.1\.61, expected 0\.1\.62/)
})

test('stages the exact npm tarball selected by the app pin', () => {
  const fixture = createFixture('0.1.62', '0.1.62')
  const tarRoot = path.join(fixture.repoRoot, 'tar-root', 'package')
  writeJson(path.join(tarRoot, 'package.json'), {
    name: '@sandbox-technologies/sol-cli',
    version: '0.1.62',
  })
  writeExecutable(path.join(tarRoot, 'dist', 'sol'), '#!/bin/sh\n# npm CLI\n'.repeat(100))
  writeExecutable(path.join(tarRoot, 'dist', 'sol.map'), '{}'.repeat(600))
  const tarball = path.join(fixture.repoRoot, 'sol-cli.tgz')
  execFileSync('tar', ['-czf', tarball, '-C', path.dirname(tarRoot), 'package'])

  const fakeBin = path.join(fixture.repoRoot, 'fake-bin')
  const fakeNpm = path.join(fakeBin, 'npm')
  writeExecutable(fakeNpm, `#!/bin/sh
set -eu
destination=""
previous=""
for argument in "$@"; do
  if [ "$previous" = "--pack-destination" ]; then destination="$argument"; fi
  previous="$argument"
done
cp "$FAKE_SOL_CLI_TARBALL" "$destination/sol-cli.tgz"
printf '[{"filename":"sol-cli.tgz"}]'
`)
  const output = execFileSync(process.execPath, [
    scriptPath,
    '--source=npm',
    `--project-root=${fixture.projectRoot}`,
    `--repo-root=${fixture.repoRoot}`,
  ], {
    encoding: 'utf8',
    env: {
      ...process.env,
      FAKE_SOL_CLI_TARBALL: tarball,
      PATH: `${fakeBin}:${process.env.PATH ?? ''}`,
    },
  })

  assert.match(output, /Staged @sandbox-technologies\/sol-cli@0\.1\.62 from npm/)
  assert.match(
    readFileSync(path.join(fixture.projectRoot, 'resources', 'sol-cli', 'sol-node'), 'utf8'),
    /npm CLI/,
  )
})

function createFixture(pinnedVersion, workspaceVersion) {
  const repoRoot = mkdtempSync(path.join(tmpdir(), 'sol-cli-stage-'))
  const projectRoot = path.join(repoRoot, 'sol')
  const packageRoot = path.join(repoRoot, 'packages', 'sol-cli')
  writeJson(path.join(projectRoot, 'package.json'), {
    devDependencies: { '@sandbox-technologies/sol-cli': `workspace:${pinnedVersion}` },
  })
  writeJson(path.join(packageRoot, 'package.json'), {
    name: '@sandbox-technologies/sol-cli',
    version: workspaceVersion,
  })
  writeExecutable(path.join(packageRoot, 'dist', 'sol'), '#!/bin/sh\n# fake CLI\n'.repeat(100))
  writeExecutable(path.join(packageRoot, 'dist', 'sol.map'), '{}'.repeat(600))
  writeExecutable(path.join(packageRoot, 'bin', 'sol-app'), '#!/bin/sh\n# fake launcher\n'.repeat(20))
  return { projectRoot, repoRoot }
}

function writeJson(filePath, value) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`)
}

function writeExecutable(filePath, body) {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, body)
  chmodSync(filePath, 0o755)
}
