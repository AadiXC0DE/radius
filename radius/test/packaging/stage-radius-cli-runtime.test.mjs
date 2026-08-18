import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const testDir = path.dirname(fileURLToPath(import.meta.url))
const scriptPath = path.resolve(testDir, '../../scripts/stage-radius-cli-runtime.mjs')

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

  const staged = path.join(fixture.projectRoot, 'resources', 'radius-cli')
  assert.match(output, /Staged @sandbox-technologies\/radius-cli@0\.1\.62 from workspace/)
  assert.match(readFileSync(path.join(staged, 'radius-node'), 'utf8'), /fake CLI/)
  assert.notEqual(statSync(path.join(staged, 'radius')).mode & 0o111, 0)
  assert.deepEqual(JSON.parse(readFileSync(path.join(staged, 'metadata.json'), 'utf8')), {
    package: '@sandbox-technologies/radius-cli',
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
    name: '@sandbox-technologies/radius-cli',
    version: '0.1.62',
  })
  writeExecutable(path.join(tarRoot, 'dist', 'radius'), '#!/bin/sh\n# npm CLI\n'.repeat(100))
  writeExecutable(path.join(tarRoot, 'dist', 'radius.map'), '{}'.repeat(600))
  const tarball = path.join(fixture.repoRoot, 'radius-cli.tgz')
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
cp "$FAKE_RADIUS_CLI_TARBALL" "$destination/radius-cli.tgz"
printf '[{"filename":"radius-cli.tgz"}]'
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
      FAKE_RADIUS_CLI_TARBALL: tarball,
      PATH: `${fakeBin}:${process.env.PATH ?? ''}`,
    },
  })

  assert.match(output, /Staged @sandbox-technologies\/radius-cli@0\.1\.62 from npm/)
  assert.match(
    readFileSync(path.join(fixture.projectRoot, 'resources', 'radius-cli', 'radius-node'), 'utf8'),
    /npm CLI/,
  )
})

function createFixture(pinnedVersion, workspaceVersion) {
  const repoRoot = mkdtempSync(path.join(tmpdir(), 'radius-cli-stage-'))
  const projectRoot = path.join(repoRoot, 'radius')
  const packageRoot = path.join(repoRoot, 'packages', 'radius-cli')
  writeJson(path.join(projectRoot, 'package.json'), {
    devDependencies: { '@sandbox-technologies/radius-cli': `workspace:${pinnedVersion}` },
  })
  writeJson(path.join(packageRoot, 'package.json'), {
    name: '@sandbox-technologies/radius-cli',
    version: workspaceVersion,
  })
  writeExecutable(path.join(packageRoot, 'dist', 'radius'), '#!/bin/sh\n# fake CLI\n'.repeat(100))
  writeExecutable(path.join(packageRoot, 'dist', 'radius.map'), '{}'.repeat(600))
  writeExecutable(path.join(packageRoot, 'bin', 'radius-app'), '#!/bin/sh\n# fake launcher\n'.repeat(20))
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
