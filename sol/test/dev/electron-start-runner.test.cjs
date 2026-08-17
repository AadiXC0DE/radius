const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const solRoot = path.resolve(__dirname, '../..')
const packageJson = JSON.parse(readFileSync(path.join(solRoot, 'package.json'), 'utf8'))
const startRunner = path.join(solRoot, 'scripts/run-electron-start.cjs')

test('all built-output development launches use the protected Electron runner', () => {
  assert.equal(packageJson.scripts.start, 'node ./scripts/run-electron-start.cjs')
  assert.match(packageJson.scripts['start:fresh'], /pnpm start/)

  const extractLive = readFileSync(path.join(solRoot, 'scripts/tab-context/extract-live.sh'), 'utf8')
  assert.match(extractLive, /pnpm start/)
})

test('the built-output runner isolates macOS development from production Safe Storage', () => {
  const env = {
    ...process.env,
    ELECTRON_CLI_ARGS: '["--remote-debugging-port=9444"]',
    ELECTRON_EXEC_PATH: '/tmp/should-be-removed',
    ELECTRON_OS_CRYPT_APP_NAME: 'Radius',
    ELECTRON_RUN_AS_NODE: '1',
    SOL_ELECTRON_START_DRY_RUN: '1',
  }
  delete env.BROWSER_SHELL_USER_DATA_DIR
  delete env.SOL_DEV_USE_MOCK_KEYCHAIN

  const result = JSON.parse(execFileSync(process.execPath, [startRunner], {
    cwd: solRoot,
    env,
    encoding: 'utf8',
  }))

  assert.match(result.command, /node_modules[/\\]\.bin[/\\]electron(?:\.cmd)?$/)
  assert.equal(result.environment.electronExecPathUnset, true)
  assert.equal(result.environment.electronRunAsNodeUnset, true)

  if (process.platform === 'darwin') {
    assert.deepEqual(result.args, ['.', '--remote-debugging-port=9444', '--use-mock-keychain'])
    assert.equal(result.environment.appName, 'Radius Dev')
    assert.match(result.environment.userDataDir, /Application Support[/\\]Radius Dev/)
    assert.doesNotMatch(result.environment.userDataDir, /Application Support[/\\]Radius(?:[/\\]|$)/)
  } else {
    assert.deepEqual(result.args, ['.', '--remote-debugging-port=9444'])
  }
})
