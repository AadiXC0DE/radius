const { mkdirSync, rmSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const path = require('node:path')

async function withDevBuildLock(lockPath, label, run) {
  // shlock ships with macOS and atomically reclaims PID files from dead owners.
  // Other hosts retain their existing build behavior.
  if (process.platform !== 'darwin') return run()
  mkdirSync(path.dirname(lockPath), { recursive: true })
  const deadline = Date.now() + 10 * 60_000
  let announced = false
  for (;;) {
    const lock = spawnSync('/usr/bin/shlock', ['-p', String(process.pid), '-f', lockPath])
    if (lock.error) throw lock.error
    if (lock.status === 0) break
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${label}: ${lockPath}`)
    if (!announced) console.log(`[${label}] waiting for another build in this checkout...`)
    announced = true
    await delay(250)
  }
  try {
    return await run()
  } finally {
    rmSync(lockPath, { force: true })
  }
}

module.exports = { withDevBuildLock }
