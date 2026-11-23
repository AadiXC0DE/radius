#!/usr/bin/env node
// Makes sure the Electron fork binary is fully installed, once, before
// anything launches it.
//
// The fork's npm package has no postinstall: `require('electron')` downloads
// and extracts the binary on first use, in place and without a lock. Test
// suites run files in parallel, so the first run after an Electron bump had
// several processes extracting into the same dist/ and left a truncated
// Electron Framework that crashed every launch (2026-11-23). This runs the
// install under a lock and checks that the framework is complete, so a
// truncated install is repaired instead of trusted.

const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const LOCK_PID_GRACE_MS = 10 * 1000
const LOCK_WAIT_MS = 30 * 60 * 1000

function packageDir() {
  return path.dirname(require.resolve('electron/package.json', { paths: [path.join(__dirname, '..')] }))
}

/** Every segment of a thin 64-bit Mach-O must lie inside the file. */
function machOComplete(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const size = fs.fstatSync(fd).size
    const header = Buffer.alloc(32)
    if (fs.readSync(fd, header, 0, 32, 0) < 32) return false
    if (header.readUInt32LE(0) !== 0xfeedfacf) return true // fat or other: not checked
    const commandsSize = header.readUInt32LE(20)
    const commands = Buffer.alloc(commandsSize)
    if (fs.readSync(fd, commands, 0, commandsSize, 32) < commandsSize) return false
    for (let offset = 0, n = header.readUInt32LE(16); n > 0; n--) {
      const cmd = commands.readUInt32LE(offset)
      if (cmd === 0x19) { // LC_SEGMENT_64
        const fileoff = Number(commands.readBigUInt64LE(offset + 40))
        const filesize = Number(commands.readBigUInt64LE(offset + 48))
        if (fileoff + filesize > size) return false
      }
      offset += commands.readUInt32LE(offset + 4)
    }
    return true
  } finally {
    fs.closeSync(fd)
  }
}

function installProblem(dir) {
  const version = require(path.join(dir, 'package.json')).version
  let executable
  try {
    executable = fs.readFileSync(path.join(dir, 'path.txt'), 'utf8')
    if (fs.readFileSync(path.join(dir, 'dist', 'version'), 'utf8').trim().replace(/^v/, '') !== version) {
      return 'the binary is a different version'
    }
  } catch {
    return 'the binary is not installed'
  }
  if (!fs.existsSync(path.join(dir, 'dist', executable))) return 'the executable is missing'
  if (process.platform === 'darwin') {
    const framework = path.join(dir, 'dist', 'Electron.app', 'Contents', 'Frameworks',
      'Electron Framework.framework', 'Versions', 'A', 'Electron Framework')
    if (!fs.existsSync(framework) || !machOComplete(framework)) return 'Electron Framework is incomplete'
  }
  return null
}

function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** The pids recorded in a lock: its owner first, then the installer it runs. */
function lockPids(owner) {
  try {
    return fs.readFileSync(owner, 'utf8').split(/\s+/).map(Number).filter(pid => Number.isInteger(pid) && pid > 0)
  } catch {
    return []
  }
}

/** The lock is a directory holding its owner's pid and, while it runs, the
 * installer child's pid. It stays held while either is alive (a killed owner
 * can leave its installer writing), however long a slow download takes. */
async function withLock(dir, fn) {
  const lock = path.join(dir, '.radius-install.lock')
  const owner = path.join(lock, 'pid')
  const deadline = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try {
      fs.mkdirSync(lock)
      fs.writeFileSync(owner, String(process.pid))
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const pids = lockPids(owner)
      // A lock with no pid yet belongs to a caller between mkdir and write;
      // give it a moment before treating it as abandoned.
      const abandoned = pids.length > 0
        ? !pids.some(processAlive)
        : Date.now() - safeMtime(lock) > LOCK_PID_GRACE_MS
      if (abandoned) {
        fs.rmSync(lock, { recursive: true, force: true })
        continue
      }
      if (Date.now() > deadline) throw new Error(`Timed out waiting for another Electron install (${lock})`)
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }
  const recordChild = pid => fs.writeFileSync(owner, `${process.pid} ${pid}`)
  try {
    return await fn(recordChild)
  } finally {
    if (lockPids(owner)[0] === process.pid) fs.rmSync(lock, { recursive: true, force: true })
  }
}

function safeMtime(file) {
  try { return fs.statSync(file).mtimeMs } catch { return Date.now() }
}

function runInstaller(dir, recordChild) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(dir, 'install.js')], { stdio: 'inherit' })
    recordChild(child.pid)
    child.on('error', reject)
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Electron install failed (exit ${code})`)))
  })
}

async function ensureElectron() {
  const dir = packageDir()
  if (!installProblem(dir)) return
  await withLock(dir, async recordChild => {
    const problem = installProblem(dir) // another process may have finished it
    if (!problem) return
    console.log(`[electron] ${problem}; installing ${path.relative(process.cwd(), dir) || dir}`)
    fs.rmSync(path.join(dir, 'path.txt'), { force: true })
    fs.rmSync(path.join(dir, 'dist'), { recursive: true, force: true })
    await runInstaller(dir, recordChild)
    const after = installProblem(dir)
    if (after) throw new Error(`Electron install is still broken: ${after}`)
  })
}

module.exports = { ensureElectron, installProblem, machOComplete, withLock }

if (require.main === module) {
  ensureElectron().catch(error => {
    console.error(`[electron] ${error.message}`)
    process.exit(1)
  })
}
