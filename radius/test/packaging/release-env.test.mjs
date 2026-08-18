import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '../..')
const scriptPath = path.join(projectRoot, 'scripts/prepare-release-env.sh')
const repoRoot = path.resolve(projectRoot, '..')
const studioBuildScriptPath = path.join(repoRoot, 'scripts/studio-build.sh')

test('release env script maps fallback public auth config into Vite main vars', () => {
  const result = runShell(
    `. "${scriptPath}"; printf '%s\\n%s\\n' "$MAIN_VITE_WORKOS_CLIENT_ID" "$MAIN_VITE_INSPECTOR_API_BASE_URL"`,
    {
      RADIUS_WORKOS_CLIENT_ID: 'client_test',
      INSPECTOR_API_BASE_URL: 'https://radiusbrowser.test',
      TCC_API_KEY: 'tcc_prod_test',
    },
  )

  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.stdout.trim().split('\n'), ['client_test', 'https://radiusbrowser.test'])
})

test('release env script maps optional TCC config into Vite main vars', () => {
  const result = runShell(
    `. "${scriptPath}"; printf '%s\\n%s\\n%s\\n%s\\n' "$MAIN_VITE_TCC_API_KEY" "$MAIN_VITE_TCC_BASE_URL" "$MAIN_VITE_TCC_PI_ENDPOINT" "$MAIN_VITE_TCC_DEBUG"`,
    {
      MAIN_VITE_WORKOS_CLIENT_ID: 'client_test',
      MAIN_VITE_INSPECTOR_API_BASE_URL: 'https://radiusbrowser.test',
      TCC_API_KEY: 'dev_test',
      TCC_BASE_URL: 'https://dev.thecontext.company',
      TCC_PI_ENDPOINT: 'https://dev.thecontext.company/v1/pi',
      TCC_DEBUG: '1',
    },
  )

  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.stdout.trim().split('\n'), [
    'dev_test',
    'https://dev.thecontext.company',
    'https://dev.thecontext.company/v1/pi',
    '1',
  ])
})

test('release env script fails before building an app without baked auth config', () => {
  const result = runShell(`. "${scriptPath}"`, {})

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /MAIN_VITE_WORKOS_CLIENT_ID/)
  assert.match(result.stderr, /MAIN_VITE_INSPECTOR_API_BASE_URL/)
  assert.match(result.stderr, /MAIN_VITE_TCC_API_KEY/)
  assert.match(result.stderr, /baked into Radius's Electron main bundle/)
})

test('release env script rejects invalid backend base URLs', () => {
  const result = runShell(`. "${scriptPath}"`, {
    MAIN_VITE_WORKOS_CLIENT_ID: 'client_test',
    MAIN_VITE_INSPECTOR_API_BASE_URL: 'radiusbrowser.test',
    MAIN_VITE_TCC_API_KEY: 'tcc_prod_test',
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /must start with http:\/\/ or https:\/\//)
})

for (const legacyBackendUrl of [
  'https://solbrowser.com',
  'https://api.solbrowser.com/v1',
  'https://tryinspector.com',
]) {
  test(`release env script rejects deprecated backend ${legacyBackendUrl}`, () => {
    const result = runShell(`. "${scriptPath}"`, {
      MAIN_VITE_WORKOS_CLIENT_ID: 'client_test',
      MAIN_VITE_INSPECTOR_API_BASE_URL: legacyBackendUrl,
      MAIN_VITE_TCC_API_KEY: 'tcc_prod_test',
    })

    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /deprecated backend host/)
    assert.match(result.stderr, /https:\/\/radiusbrowser\.com/)
  })
}

test('release env script rejects the legacy WorkOS client for Radius builds', () => {
  const result = runShell(`. "${scriptPath}"`, {
    MAIN_VITE_WORKOS_CLIENT_ID: 'client_inspector',
    RADIUS_WORKOS_CLIENT_ID: 'client_radius',
    INSPECTOR_WORKOS_CLIENT_ID: 'client_inspector',
    MAIN_VITE_INSPECTOR_API_BASE_URL: 'https://radiusbrowser.test',
    MAIN_VITE_TCC_API_KEY: 'tcc_prod_test',
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /legacy WorkOS application/)
  assert.match(result.stderr, /Set MAIN_VITE_WORKOS_CLIENT_ID to RADIUS_WORKOS_CLIENT_ID/)
})

test('release env script requires Sentry token for production Release Kit builds', () => {
  const result = runShell(`. "${scriptPath}"`, {
    MAIN_VITE_WORKOS_CLIENT_ID: 'client_test',
    MAIN_VITE_INSPECTOR_API_BASE_URL: 'https://radiusbrowser.test',
    MAIN_VITE_TCC_API_KEY: 'tcc_prod_test',
    RELEASE_KIT_LANE: 'production',
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /SENTRY_AUTH_TOKEN/)
  assert.match(result.stderr, /production Sentry sourcemaps and native debug files/)
})

test('release env script allows non-production Release Kit builds without Sentry token', () => {
  const result = runShell(`. "${scriptPath}"`, {
    MAIN_VITE_WORKOS_CLIENT_ID: 'client_test',
    MAIN_VITE_INSPECTOR_API_BASE_URL: 'https://radiusbrowser.test',
    MAIN_VITE_TCC_API_KEY: 'tcc_prod_test',
    RELEASE_KIT_LANE: 'preview',
  })

  assert.equal(result.status, 0, result.stderr)
})

test('release env script disables Sentry uploads for preview candidates', () => {
  const result = runShell(
    `. "${scriptPath}"; if [ "\${SENTRY_AUTH_TOKEN+x}" = x ]; then printf set; else printf unset; fi`,
    {
      MAIN_VITE_WORKOS_CLIENT_ID: 'client_test',
      MAIN_VITE_INSPECTOR_API_BASE_URL: 'https://radiusbrowser.test',
      MAIN_VITE_TCC_API_KEY: 'tcc_prod_test',
      RELEASE_KIT_LANE: 'preview',
      SENTRY_AUTH_TOKEN: 'test-token',
    },
  )

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'unset')
})

test('release env script preserves Sentry uploads for production candidates', () => {
  const result = runShell(
    `. "${scriptPath}"; printf '%s' "$SENTRY_AUTH_TOKEN"`,
    {
      MAIN_VITE_WORKOS_CLIENT_ID: 'client_test',
      MAIN_VITE_INSPECTOR_API_BASE_URL: 'https://radiusbrowser.test',
      MAIN_VITE_TCC_API_KEY: 'tcc_prod_test',
      RELEASE_KIT_LANE: 'production',
      SENTRY_AUTH_TOKEN: 'test-token',
    },
  )

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'test-token')
})

test('Mac Studio build uses Radius release env keys for packaged auth config', () => {
  const source = readFileSync(studioBuildScriptPath, 'utf8')

  assert.match(source, /source radius\/scripts\/prepare-release-env\.sh/)
  assert.match(source, /MAIN_VITE_WORKOS_CLIENT_ID=\$MAIN_VITE_WORKOS_CLIENT_ID/)
  assert.match(source, /MAIN_VITE_INSPECTOR_API_BASE_URL=\$MAIN_VITE_INSPECTOR_API_BASE_URL/)
  assert.match(source, /MAIN_VITE_TCC_API_KEY=\$TCC_API_KEY/)
  assert.doesNotMatch(source, /WORKOS_CLIENT_ID="\$\(grep "\^WORKOS_CLIENT_ID=/)
  assert.doesNotMatch(source, /API_URL="\$\(grep "\^API_URL=/)
})

function runShell(command, env) {
  const result = spawnSync('sh', ['-c', command], {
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
