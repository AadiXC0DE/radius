import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const { installProblem, machOComplete } = createRequire(import.meta.url)('../../scripts/ensure-electron.cjs') as {
  installProblem(dir: string): string | null
  machOComplete(file: string): boolean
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
