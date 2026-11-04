import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '../..')
const scriptPath = path.join(projectRoot, 'scripts/upload-sentry-debug-files.mjs')

test('Sentry debug file uploader dry-run discovers packaged app and dSYM companions', () => {
  const fixture = createFixture()

  const result = runUploader([fixture.appOutDir, '--arch', 'arm64', '--dry-run'], {})

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /dry run/)
  assert.match(result.stdout, /Radius\.app/)
  assert.match(result.stdout, /Radius\.app\.dSYM/)
})

test('Sentry debug file uploader does not collect sibling architecture debug files', () => {
  const fixture = createFixture()
  const x64DsymPath = path.join(fixture.root, 'dist', 'mac', 'Radius.app.dSYM', 'Contents', 'Resources', 'DWARF', 'Radius')
  mkdirSync(path.dirname(x64DsymPath), { recursive: true })
  writeFileSync(x64DsymPath, 'x64-debug')

  const result = runUploader([fixture.appOutDir, '--arch', 'arm64', '--dry-run'], {})

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /mac-arm64\/Radius\.app\.dSYM/)
  assert.doesNotMatch(result.stdout, /dist\/mac\/Radius\.app\.dSYM/)
})

test('Sentry debug file uploader keeps same-output debug companions', () => {
  const fixture = createFixture()
  const helperDsymPath = path.join(fixture.appOutDir, 'Radius Helper.app.dSYM', 'Contents', 'Resources', 'DWARF', 'Radius Helper')
  const addonSymPath = path.join(fixture.appOutDir, 'native-addon.sym')
  const addonDebugPath = path.join(fixture.appOutDir, 'native-addon.debug')
  mkdirSync(path.dirname(helperDsymPath), { recursive: true })
  writeFileSync(helperDsymPath, 'helper-debug')
  writeFileSync(addonSymPath, 'addon-sym')
  writeFileSync(addonDebugPath, 'addon-debug')

  const result = runUploader([fixture.appOutDir, '--arch', 'arm64', '--dry-run'], {})

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /mac-arm64\/Radius Helper\.app\.dSYM/)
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

test('Sentry debug file uploader requires Electron debug files for production uploads', () => {
  const fixture = createFixture()
  const sentryCli = createExecutable(fixture.root, 'sentry-cli', '#!/bin/sh\nexit 0\n')

  const result = runUploader([fixture.appOutDir, '--arch', 'arm64'], {
    RELEASE_KIT_LANE: 'production',
    SENTRY_AUTH_TOKEN: 'test-token',
    SENTRY_CLI_BIN: sentryCli,
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /matching Electron debug-file directory is required/)
})

test('Sentry debug file uploader UUID-validates the packaged Framework before upload', () => {
  const fixture = createNativeDebugFixture({ matchingUuid: true })
  const result = runUploader([
    fixture.appOutDir,
    '--arch', 'arm64',
    '--debug-files-dir', fixture.debugFilesDir,
  ], fixture.env)

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /validated Electron Framework UUID aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/)
  const sentryCalls = readFileSync(fixture.sentryLog, 'utf8')
  assert.match(sentryCalls, /debug-files check .*Electron Framework\.dSYM/)
  assert.match(sentryCalls, /debug-files upload/)
  assert.match(sentryCalls, /Electron Framework\.dSYM/)
  const trustCalls = readFileSync(fixture.sentryTrustLog, 'utf8').trim().split('\n').map((line) => line.split('\t'))
  assert.deepEqual(trustCalls.map(([command]) => command), ['check', 'upload'])
  for (const [, caFile, caDirectory, propertiesFile] of trustCalls) {
    assert.equal(caFile, path.join(projectRoot, 'build/sentry-trust/cacert-2026-10-20.pem'))
    assert.equal(caDirectory, path.join(projectRoot, 'build/sentry-trust/empty-certs'))
    assert.equal(readFileSync(propertiesFile, 'utf8'), 'http.verify_ssl=true\n')
  }
})

test('Sentry debug file uploader waits long enough for Sentry to process fresh symbols', () => {
  const fixture = createNativeDebugFixture({ matchingUuid: true })
  const result = runUploader([
    fixture.appOutDir,
    '--arch', 'arm64',
    '--debug-files-dir', fixture.debugFilesDir,
  ], fixture.env)

  assert.equal(result.status, 0, result.stderr)
  assert.match(readFileSync(fixture.sentryLog, 'utf8'), /debug-files upload .*--wait-for 600 /)
})

test('Sentry debug file uploader retries an upload whose symbols are still processing', () => {
  const fixture = createNativeDebugFixture({ matchingUuid: true, uploadFailures: 2 })
  const result = runUploader([
    fixture.appOutDir,
    '--arch', 'arm64',
    '--debug-files-dir', fixture.debugFilesDir,
  ], { ...fixture.env, RADIUS_SENTRY_UPLOAD_RETRY_DELAY_MS: '0' })

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /exit code 1 \(attempt 1\/3\); retrying/)
  assert.match(result.stderr, /exit code 1 \(attempt 2\/3\); retrying/)
  assert.equal(uploadCalls(fixture).length, 3)
})

test('Sentry debug file uploader fails after exhausting upload attempts', () => {
  const fixture = createNativeDebugFixture({ matchingUuid: true, uploadFailures: 5 })
  const result = runUploader([
    fixture.appOutDir,
    '--arch', 'arm64',
    '--debug-files-dir', fixture.debugFilesDir,
    '--upload-attempts', '2',
  ], { ...fixture.env, RADIUS_SENTRY_UPLOAD_RETRY_DELAY_MS: '0' })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /upload failed with exit code 1 after 2 attempt\(s\)/)
  assert.equal(uploadCalls(fixture).length, 2)
})

test('Sentry debug file uploader does not retry when sentry-cli cannot be started', () => {
  const fixture = createFixture()
  const result = runUploader([fixture.appOutDir, '--arch', 'arm64'], {
    RELEASE_KIT_LANE: 'preview',
    SENTRY_AUTH_TOKEN: 'test-token',
    SENTRY_CLI_BIN: path.join(fixture.root, 'missing-sentry-cli'),
    RADIUS_SENTRY_UPLOAD_RETRY_DELAY_MS: '0',
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /sentry-cli debug-files upload could not run: .*ENOENT/)
  assert.doesNotMatch(result.stderr, /retrying/)
})

test('Sentry debug file uploader does not retry an upload killed by a signal', () => {
  const fixture = createNativeDebugFixture({ matchingUuid: true, uploadSignal: 'TERM' })
  const result = runUploader([
    fixture.appOutDir,
    '--arch', 'arm64',
    '--debug-files-dir', fixture.debugFilesDir,
  ], { ...fixture.env, RADIUS_SENTRY_UPLOAD_RETRY_DELAY_MS: '0' })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /sentry-cli debug-files upload was terminated by SIGTERM/)
  assert.doesNotMatch(result.stderr, /retrying/)
  assert.equal(uploadCalls(fixture).length, 1)
})

test('Sentry debug file uploader rejects an invalid upload attempt count', () => {
  const fixture = createNativeDebugFixture({ matchingUuid: true })
  const result = runUploader([
    fixture.appOutDir,
    '--arch', 'arm64',
    '--debug-files-dir', fixture.debugFilesDir,
    '--upload-attempts', '0',
  ], fixture.env)

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /--upload-attempts must be a positive integer/)
  assert.equal(existsSync(fixture.sentryLog), false)
})

test('Sentry debug file uploader rejects custom trust before checking or uploading symbols', () => {
  const fixture = createNativeDebugFixture({ matchingUuid: true })
  const result = runUploader([
    fixture.appOutDir,
    '--arch', 'arm64',
    '--debug-files-dir', fixture.debugFilesDir,
  ], { ...fixture.env, SSL_CERT_DIR: '/unreviewed-system-certs' })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /cannot safely preserve SSL_CERT_DIR/)
  assert.equal(existsSync(fixture.sentryLog), false)
})

test('Sentry debug file uploader rejects a Framework dSYM UUID mismatch', () => {
  const fixture = createNativeDebugFixture({ matchingUuid: false })
  const result = runUploader([
    fixture.appOutDir,
    '--arch', 'arm64',
    '--debug-files-dir', fixture.debugFilesDir,
  ], fixture.env)

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /dSYM UUID .* does not match packaged framework UUID/)
})

test('Sentry debug file uploader rejects a symbol archive for the wrong architecture', () => {
  const fixture = createNativeDebugFixture({ matchingUuid: true })
  const result = runUploader([
    fixture.appOutDir,
    '--arch', 'x64',
    '--debug-files-dir', fixture.debugFilesDir,
  ], fixture.env)

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /receipt architecture arm64 does not match x64/)
})

test('Sentry debug file uploader rejects symtab-only debug companions', () => {
  const fixture = createNativeDebugFixture({ matchingUuid: true, sentryHasDebug: false })
  const result = runUploader([
    fixture.appOutDir,
    '--arch', 'arm64',
    '--debug-files-dir', fixture.debugFilesDir,
  ], fixture.env)

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /does not contain private debug information \(symtab\)/)
})

test('Release Kit Radius recipe uploads native Sentry debug files after packaging', () => {
  const recipe = readFileSync(path.join(projectRoot, '.release-kit/config.yml'), 'utf8')
  const packageJson = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))

  assert.match(recipe, /scripts\/upload-sentry-debug-files\.mjs "\$APP_OUT_DIR" --arch "\$\{RELEASE_KIT_MATRIX_ARCH\}"/)
  assert.equal(packageJson.devDependencies['@sentry/cli'], '2.58.5')
})

function createFixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'radius-sentry-debug-files-'))
  const appOutDir = path.join(root, 'dist', 'mac-arm64')
  const appPath = path.join(appOutDir, 'Radius.app')
  const appExecutable = path.join(appPath, 'Contents', 'MacOS', 'Radius')
  const dsymPath = path.join(appOutDir, 'Radius.app.dSYM', 'Contents', 'Resources', 'DWARF', 'Radius')
  mkdirSync(path.dirname(appExecutable), { recursive: true })
  mkdirSync(path.dirname(dsymPath), { recursive: true })
  writeFileSync(appExecutable, 'mach-o')
  writeFileSync(dsymPath, 'debug')
  return { appOutDir, appPath, root }
}

function createNativeDebugFixture({ matchingUuid, sentryHasDebug = true, uploadFailures = 0, uploadSignal }) {
  const fixture = createFixture()
  const frameworkBinary = path.join(fixture.appPath, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Electron Framework')
  const debugFilesDir = path.join(fixture.root, 'electron-debug-files')
  const frameworkDwarf = path.join(debugFilesDir, 'Electron Framework.dSYM', 'Contents', 'Resources', 'DWARF', 'Electron Framework')
  mkdirSync(path.dirname(frameworkBinary), { recursive: true })
  mkdirSync(path.dirname(frameworkDwarf), { recursive: true })
  writeFileSync(frameworkBinary, 'framework')
  writeFileSync(frameworkDwarf, 'framework-debug')
  writeFileSync(path.join(debugFilesDir, 'electron-debug-files.json'), `${JSON.stringify({
    schemaVersion: 1,
    version: '43.0.0-test',
    arch: 'arm64',
    artifactName: 'electron-v43.0.0-test-darwin-arm64-dsym.tar.xz',
  })}\n`)

  const dwarfdump = createExecutable(fixture.root, 'dwarfdump', matchingUuid
    ? '#!/bin/sh\necho "UUID: AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA (arm64) $2"\n'
    : '#!/bin/sh\ncase "$2" in *dSYM*) uuid="BBBBBBBB-BBBB-BBBB-BBBB-BBBBBBBBBBBB" ;; *) uuid="AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA" ;; esac\necho "UUID: $uuid (arm64) $2"\n')
  const sentryLog = path.join(fixture.root, 'sentry-cli.log')
  const sentryTrustLog = path.join(fixture.root, 'sentry-trust.log')
  const debugInformation = sentryHasDebug ? 'symtab, debug' : 'symtab'
  const sentryCli = createExecutable(fixture.root, 'sentry-cli', `#!/bin/sh
printf "%s\\n" "$*" >> "$SENTRY_CLI_LOG"
printf "%s\\t%s\\t%s\\t%s\\n" "$2" "$SSL_CERT_FILE" "$SSL_CERT_DIR" "$SENTRY_PROPERTIES" >> "$SENTRY_TRUST_LOG"
if [ "$2" = "check" ]; then
  printf "Debug Info File Check\\n  Contained debug information:\\n    > ${debugInformation}\\n  Usable: yes\\n"
fi
if [ "$2" = "upload" ]; then
  ${uploadSignal ? `kill -${uploadSignal} $$` : ''}
  failures="$(grep -c "debug-files upload" "$SENTRY_CLI_LOG")"
  if [ "$failures" -le ${uploadFailures} ]; then
    echo "Error: some symbols did not process correctly" >&2
    exit 1
  fi
fi
`)

  return {
    ...fixture,
    debugFilesDir,
    sentryLog,
    sentryTrustLog,
    env: {
      DWARFDUMP_BIN: dwarfdump,
      RADIUS_ELECTRON_VERSION: '43.0.0-test',
      RELEASE_KIT_LANE: 'production',
      SENTRY_AUTH_TOKEN: 'test-token',
      SENTRY_CLI_BIN: sentryCli,
      SENTRY_CLI_LOG: sentryLog,
      SENTRY_TRUST_LOG: sentryTrustLog,
    },
  }
}

function uploadCalls(fixture) {
  return readFileSync(fixture.sentryLog, 'utf8').split('\n').filter((line) => line.startsWith('debug-files upload'))
}

function createExecutable(root, name, contents) {
  const executable = path.join(root, name)
  writeFileSync(executable, contents)
  chmodSync(executable, 0o755)
  return executable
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
