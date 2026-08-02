import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '../..')
const repoRoot = path.resolve(projectRoot, '..')
const scriptPath = path.join(projectRoot, 'scripts/upload-sentry-debug-files.mjs')

test('Sentry debug file uploader dry-run discovers packaged app and dSYM companions', () => {
  const fixture = createFixture()

  const result = runUploader([fixture.appOutDir, '--arch', 'arm64', '--dry-run'], {})

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /dry run/)
  assert.match(result.stdout, /Sol\.app/)
  assert.match(result.stdout, /Sol\.app\.dSYM/)
})

test('Sentry debug file uploader does not collect sibling architecture debug files', () => {
  const fixture = createFixture()
  const x64DsymPath = path.join(fixture.root, 'dist', 'mac', 'Sol.app.dSYM', 'Contents', 'Resources', 'DWARF', 'Sol')
  mkdirSync(path.dirname(x64DsymPath), { recursive: true })
  writeFileSync(x64DsymPath, 'x64-debug')

  const result = runUploader([fixture.appOutDir, '--arch', 'arm64', '--dry-run'], {})

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /mac-arm64\/Sol\.app\.dSYM/)
  assert.doesNotMatch(result.stdout, /dist\/mac\/Sol\.app\.dSYM/)
})

test('Sentry debug file uploader keeps same-output debug companions', () => {
  const fixture = createFixture()
  const helperDsymPath = path.join(fixture.appOutDir, 'Sol Helper.app.dSYM', 'Contents', 'Resources', 'DWARF', 'Sol Helper')
  const addonSymPath = path.join(fixture.appOutDir, 'native-addon.sym')
  const addonDebugPath = path.join(fixture.appOutDir, 'native-addon.debug')
  mkdirSync(path.dirname(helperDsymPath), { recursive: true })
  writeFileSync(helperDsymPath, 'helper-debug')
  writeFileSync(addonSymPath, 'addon-sym')
  writeFileSync(addonDebugPath, 'addon-debug')

  const result = runUploader([fixture.appOutDir, '--arch', 'arm64', '--dry-run'], {})

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /mac-arm64\/Sol Helper\.app\.dSYM/)
  assert.match(result.stdout, /mac-arm64\/native-addon\.sym/)
  assert.match(result.stdout, /mac-arm64\/native-addon\.debug/)
})

test('Sentry debug file uploader requires a token for production Release Kit builds', () => {
  const fixture = createFixture()

  const result = runUploader([fixture.appOutDir], {
    RELEASE_KIT_LANE: 'production',
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /SENTRY_AUTH_TOKEN is required/)
})

test('Sentry debug file uploader skips non-production Release Kit builds without a token', () => {
  const fixture = createFixture()

  const result = runUploader([fixture.appOutDir], {
    RELEASE_KIT_LANE: 'preview',
  })

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /skipping native debug file upload/)
})

test('Release Kit Sol recipe uploads native Sentry debug files after packaging', () => {
  const recipe = readFileSync(path.join(projectRoot, '.release-kit/config.yml'), 'utf8')
  const packageJson = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))

  assert.match(recipe, /scripts\/upload-sentry-debug-files\.mjs "\$APP_OUT_DIR" --arch "\$\{RELEASE_KIT_MATRIX_ARCH\}"/)
  assert.equal(packageJson.devDependencies['@sentry/cli'], '2.58.5')
})

function createFixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'sol-sentry-debug-files-'))
  const appOutDir = path.join(root, 'dist', 'mac-arm64')
  const appPath = path.join(appOutDir, 'Sol.app')
  const appExecutable = path.join(appPath, 'Contents', 'MacOS', 'Sol')
  const dsymPath = path.join(appOutDir, 'Sol.app.dSYM', 'Contents', 'Resources', 'DWARF', 'Sol')
  mkdirSync(path.dirname(appExecutable), { recursive: true })
  mkdirSync(path.dirname(dsymPath), { recursive: true })
  writeFileSync(appExecutable, 'mach-o')
  writeFileSync(dsymPath, 'debug')
  return { appOutDir, appPath, root }
}

function runUploader(args, env) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: projectRoot,
    env: {
      PATH: process.env.PATH,
      ...env,
    },
    encoding: 'utf8',
  })

  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  }
}
