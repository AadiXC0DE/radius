#!/usr/bin/env node

const { execFileSync, spawn } = require('node:child_process')
const path = require('node:path')

const { resolveDevElectronCliArgs } = require('./resolve-dev-electron-cli-args.cjs')

const env = { ...process.env }
for (const name of [
  'ELECTRON_EXEC_PATH',
  'ELECTRON_OVERRIDE_DIST_PATH',
  'ELECTRON_RUN_AS_NODE',
  'USE_LOCAL_LINK_ELECTRON',
]) {
  delete env[name]
}

if (process.platform === 'darwin') {
  // A local Electron.app is ad-hoc signed, so it must never claim the
  // production Radius OSCrypt identity or touch the production Keychain item.
  env.ELECTRON_OS_CRYPT_APP_NAME = 'Radius Dev'
  if (!env.BROWSER_SHELL_USER_DATA_DIR?.trim()) {
    env.BROWSER_SHELL_USER_DATA_DIR = execFileSync(
      process.execPath,
      [path.join(__dirname, 'resolve-dev-user-data-dir.cjs')],
      { cwd: process.cwd(), env, encoding: 'utf8' },
    ).trim()
  }
}

const electronBin = path.join(
  process.cwd(),
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron.cmd' : 'electron',
)
const args = ['.', ...resolveDevElectronCliArgs(env)]

if (env.RADIUS_ELECTRON_START_DRY_RUN === '1') {
  process.stdout.write(JSON.stringify({
    command: electronBin,
    args,
    environment: {
      appName: env.ELECTRON_OS_CRYPT_APP_NAME,
      userDataDir: env.BROWSER_SHELL_USER_DATA_DIR,
      electronExecPathUnset: env.ELECTRON_EXEC_PATH === undefined,
      electronRunAsNodeUnset: env.ELECTRON_RUN_AS_NODE === undefined,
    },
  }))
  process.exit(0)
}

const child = spawn(electronBin, args, {
  stdio: 'inherit',
  env,
})

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 1)
})

child.on('error', (error) => {
  console.error(error)
  process.exit(1)
})
