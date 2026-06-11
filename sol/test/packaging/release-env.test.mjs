import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '../..')
const scriptPath = path.join(projectRoot, 'scripts/prepare-release-env.sh')

test('release env script maps fallback public auth config into Vite main vars', () => {
  const result = runShell(
    `. "${scriptPath}"; printf '%s\\n%s\\n' "$MAIN_VITE_WORKOS_CLIENT_ID" "$MAIN_VITE_INSPECTOR_API_BASE_URL"`,
    {
      SOL_WORKOS_CLIENT_ID: 'client_test',
      INSPECTOR_API_BASE_URL: 'https://solbrowser.test',
    },
  )

  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.stdout.trim().split('\n'), ['client_test', 'https://solbrowser.test'])
})

test('release env script fails before building an app without baked auth config', () => {
  const result = runShell(`. "${scriptPath}"`, {})

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /MAIN_VITE_WORKOS_CLIENT_ID/)
  assert.match(result.stderr, /MAIN_VITE_INSPECTOR_API_BASE_URL/)
  assert.match(result.stderr, /baked into Sol's Electron main bundle/)
})

test('release env script rejects invalid backend base URLs', () => {
  const result = runShell(`. "${scriptPath}"`, {
    MAIN_VITE_WORKOS_CLIENT_ID: 'client_test',
    MAIN_VITE_INSPECTOR_API_BASE_URL: 'solbrowser.test',
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /must start with http:\/\/ or https:\/\//)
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
