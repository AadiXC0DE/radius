import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readMachOArchitectures } from '../../src/main/lib/agent-runtime/macho-architecture.ts'

function thin(cpu: number, little = true) {
  const buffer = Buffer.alloc(32)
  if (little) { buffer.writeUInt32LE(0xfeedfacf); buffer.writeUInt32LE(cpu, 4) }
  else { buffer.writeUInt32BE(0xfeedfacf); buffer.writeUInt32BE(cpu, 4) }
  return buffer
}
function fat(fat64 = false, little = false) {
  const buffer = Buffer.alloc(192)
  const write = (value: number, at: number) => little ? buffer.writeUInt32LE(value, at) : buffer.writeUInt32BE(value, at)
  const write64 = (value: number, at: number) => little ? buffer.writeBigUInt64LE(BigInt(value), at) : buffer.writeBigUInt64BE(BigInt(value), at)
  write(fat64 ? 0xcafebabf : 0xcafebabe, 0); write(2, 4)
  for (const [index, cpu] of [0x01000007, 0x0100000c].entries()) {
    const entry = 8 + index * (fat64 ? 32 : 20), offset = 128 + 32 * index
    write(cpu, entry)
    if (fat64) { write64(offset, entry + 8); write64(32, entry + 16) }
    else { write(offset, entry + 8); write(32, entry + 12) }
    thin(cpu).copy(buffer, offset)
  }
  return buffer
}
async function inspect(buffer: Buffer) {
  const root = await mkdtemp(path.join(tmpdir(), 'radius-macho-'))
  try {
    const file = path.join(root, 'agent')
    await writeFile(file, buffer)
    return await readMachOArchitectures(file)
  } finally { await rm(root, { recursive: true, force: true }) }
}

test('reads both native agent architectures from thin and universal headers', async () => {
  assert.deepEqual(await inspect(thin(0x0100000c)), ['arm64'])
  assert.deepEqual(await inspect(thin(0x01000007, false)), ['x64'])
  for (const wide of [false, true]) for (const little of [false, true]) {
    assert.deepEqual(await inspect(fat(wide, little)), ['x64', 'arm64'])
  }
})

test('rejects truncated, non-Mach-O and out-of-range architecture tables', async () => {
  for (const bytes of [Buffer.alloc(4), Buffer.alloc(40), thin(0x0100000c).subarray(0, 16), fat().subarray(0, 30)]) {
    await assert.rejects(inspect(bytes), /Mach-O/)
  }
  const tooMany = fat(); tooMany.writeUInt32BE(65, 4)
  await assert.rejects(inspect(tooMany), /architecture count/)
  const outOfBounds = fat(true); outOfBounds.writeBigUInt64BE(2n ** 63n, 16)
  await assert.rejects(inspect(outOfBounds), /bounds/)
  const overlapsTable = fat(); overlapsTable.writeUInt32BE(8, 16)
  await assert.rejects(inspect(overlapsTable), /bounds/)
})

test('verifies the architecture inside the slice rather than trusting only the fat table', async () => {
  const bytes = fat(); thin(0x01000007).copy(bytes, 160)
  await assert.rejects(inspect(bytes), /does not match/)
  assert.deepEqual(await inspect(thin(7)), [], '32-bit x86 cannot satisfy an x64 agent')
})

test('reads the running Node executable without any developer-tool subprocess', { skip: process.platform !== 'darwin' }, async () => {
  assert.ok((await readMachOArchitectures(process.execPath)).includes(process.arch))
})
