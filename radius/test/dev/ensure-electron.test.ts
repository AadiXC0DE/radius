import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const { installProblem, machOComplete, withLock } = createRequire(import.meta.url)('../../scripts/ensure-electron.cjs') as {
  installProblem(dir: string): string | null
  machOComplete(file: string): boolean
  withLock<T>(dir: string, fn: (recordChild: (pid: number) => void) => T | Promise<T>): Promise<T>
}

/** A thin 64-bit Mach-O with one segment covering bytes [0, segmentEnd). */
function machO(segmentEnd: number, fileSize: number): Buffer {
  const file = Buffer.alloc(fileSize)
  file.writeUInt32LE(0xfeedfacf, 0) // MH_MAGIC_64
  file.writeUInt32LE(1, 16) // ncmds
  file.writeUInt32LE(72, 20) // sizeofcmds
  file.writeUInt32LE(0x19, 32) // LC_SEGMENT_64
  file.writeUInt32LE(72, 36) // cmdsize
  file.writeBigUInt64LE(0n, 32 + 40) // fileoff
  file.writeBigUInt64LE(BigInt(segmentEnd), 32 + 48) // filesize
  return file
}

function electronPackage(version: string, distVersion: string | null) {
  const dir = mkdtempSync(join(tmpdir(), 'ensure-electron-'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ version }))
  if (distVersion === null) return dir
  const frameworkDir = join(dir, 'dist/Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A')
  mkdirSync(join(dir, 'dist/Electron.app/Contents/MacOS'), { recursive: true })
  mkdirSync(frameworkDir, { recursive: true })
  writeFileSync(join(dir, 'dist/Electron.app/Contents/MacOS/Electron'), '')
  writeFileSync(join(frameworkDir, 'Electron Framework'), machO(4096, 4096))
  writeFileSync(join(dir, 'dist/version'), distVersion)
  writeFileSync(join(dir, 'path.txt'), 'Electron.app/Contents/MacOS/Electron')
  return dir
}

test('a Mach-O cut short of its segments is incomplete', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ensure-electron-macho-'))
  writeFileSync(join(dir, 'whole'), machO(4096, 4096))
  writeFileSync(join(dir, 'cut'), machO(4096, 3000))
  assert.equal(machOComplete(join(dir, 'whole')), true)
  assert.equal(machOComplete(join(dir, 'cut')), false)
})

test('an install is accepted only when the binary matches the package', () => {
  assert.equal(installProblem(electronPackage('1.2.3', '1.2.3')), null)
  assert.equal(installProblem(electronPackage('1.2.3', null)), 'the binary is not installed')
  assert.equal(installProblem(electronPackage('1.2.3', 'v1.2.2')), 'the binary is a different version')
})

test('a truncated Electron Framework is reported on macOS', { skip: process.platform !== 'darwin' }, () => {
  const dir = electronPackage('1.2.3', '1.2.3')
  writeFileSync(join(dir, 'dist/Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework'), machO(4096, 2048))
  assert.equal(installProblem(dir), 'Electron Framework is incomplete')
})

/** A pid that belonged to a process which has since exited. */
function exitedPid(): number {
  const result = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'])
  return Number(result.stdout.toString())
}

test('a lock left by an exited owner and installer is taken over', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ensure-electron-lock-'))
  mkdirSync(join(dir, '.radius-install.lock'))
  writeFileSync(join(dir, '.radius-install.lock/pid'), `${exitedPid()} ${exitedPid()}`)
  assert.equal(await withLock(dir, () => readFileSync(join(dir, '.radius-install.lock/pid'), 'utf8')), String(process.pid))
  assert.equal(existsSync(join(dir, '.radius-install.lock')), false)
})

test('a lock stays held while its installer runs, even after the owner exits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ensure-electron-lock-'))
  const installer = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'])
  mkdirSync(join(dir, '.radius-install.lock'))
  writeFileSync(join(dir, '.radius-install.lock/pid'), `${exitedPid()} ${installer.pid}`)
  const exited = new Promise(resolve => installer.on('exit', resolve))
  let installerDone = false
  void exited.then(() => { installerDone = true })
  await withLock(dir, () => assert.equal(installerDone, true, 'took the lock while the installer still ran'))
})

test('a caller never removes a lock another caller now owns', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ensure-electron-lock-'))
  await withLock(dir, () => writeFileSync(join(dir, '.radius-install.lock/pid'), String(process.ppid)))
  assert.equal(readFileSync(join(dir, '.radius-install.lock/pid'), 'utf8'), String(process.ppid))
})
