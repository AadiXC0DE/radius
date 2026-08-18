#!/usr/bin/env node

const { spawn } = require('node:child_process')
const path = require('node:path')
const { resolveDevElectronCliArgs } = require('./resolve-dev-electron-cli-args.cjs')

const electronArgs = resolveDevElectronCliArgs()
const electronViteBin = path.join(
  process.cwd(),
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron-vite.cmd' : 'electron-vite',
)
const args = ['dev']

if (electronArgs.length > 0) {
  args.push('--', ...electronArgs)
}

if (process.env.RADIUS_ELECTRON_VITE_DEV_DRY_RUN === '1') {
  process.stdout.write(JSON.stringify({ command: electronViteBin, args }))
  process.exit(0)
}

const child = spawn(electronViteBin, args, {
  stdio: 'inherit',
  env: process.env,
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
