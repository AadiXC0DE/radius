import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { instantiateGhostty } from '../../../packages/ghostty-terminal/src/engine.ts'

const engine = readFile(new URL('../../../packages/ghostty-terminal/assets/ghostty-vt.wasm', import.meta.url)).then(instantiateGhostty)
const command = (control: string, data: Uint8Array = new Uint8Array()) => `\x1b_G${control};${Buffer.from(data).toString('base64')}\x1b\\`
const red = Uint8Array.of(255, 0, 0, 255)
const transmit = (control = '') => command(`a=T,f=32,s=1,v=1,i=42,C=1${control}`, red)

function png(width: number, height: number, pixels: Uint8Array): Buffer {
  const chunk = (type: string, payload: Uint8Array) => {
    const data = Buffer.concat([Buffer.from(type), payload])
    const size = Buffer.alloc(4), crc = Buffer.alloc(4)
    size.writeUInt32BE(payload.length); crc.writeUInt32BE(crc32(data))
    return Buffer.concat([size, data, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6
  const rows = Array.from({ length: height }, (_, row) => Buffer.concat([Buffer.from([0]), pixels.slice(row * width * 4, (row + 1) * width * 4)]))
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', new Uint8Array())])
}

test('Kitty support query replies via the existing protocol channel, without placing an image', async () => {
  const { ghostty } = await engine, t = ghostty.createTerminal(20, 6)
  try {
    t.write(command('a=q,i=31,t=d,f=24,s=1,v=1', Uint8Array.of(0, 0, 0)))
    assert.equal(t.readResponse(), '\x1b_Gi=31;OK\x1b\\')
    assert.deepEqual(t.getGraphicsPlacements(), [])
    t.write('\x1b[6n')
    assert.equal(t.readResponse(), '\x1b[1;1R')
  } finally { t.free() }
})

test('RGB, RGBA, PNG and zlib payloads are decoded by the shipped WASM', async () => {
  const { ghostty } = await engine
  for (const [control, data, expected] of [
    ['f=24,s=1,v=1', red.slice(0, 3), red.slice(0, 3)],
    ['f=32,s=1,v=1', red, red],
    ['f=100', png(1, 1, red), red],
    ['f=32,s=1,v=1,o=z', deflateSync(red), red],
    ['f=100,o=z', deflateSync(png(1, 1, red)), red],
  ] as const) {
    const t = ghostty.createTerminal(20, 6)
    try {
      t.write(command(`a=T,i=42,C=1,${control}`, data))
      assert.equal(t.readResponse(), '\x1b_Gi=42;OK\x1b\\', control)
      const [image] = t.getGraphicsPlacements()
      assert(image, control)
      assert.equal(image.width, 1); assert.equal(image.height, 1)
      assert.deepEqual(image.pixels, new Uint8Array(expected), control)
      assert.equal(t.getCursor().x, 0); assert.equal(t.getCursor().y, 0)
    } finally { t.free() }
  }
})

test('APC and multi-chunk transfers survive every PTY byte boundary without leaking payload text', async () => {
  const { ghostty } = await engine, t = ghostty.createTerminal(20, 6)
  try {
    const first = command('a=T,f=32,s=1,v=1,i=42,C=1,m=1', red.slice(0, 3))
    for (const byte of new TextEncoder().encode(first)) t.write(Uint8Array.of(byte))
    assert.equal(t.readResponse(), null); assert.deepEqual(t.getGraphicsPlacements(), [])
    for (const byte of new TextEncoder().encode(command('m=0', red.slice(3)))) t.write(Uint8Array.of(byte))
    assert.equal(t.readResponse(), '\x1b_Gi=42;OK\x1b\\')
    assert.deepEqual(t.getGraphicsPlacements()[0].pixels, red)
    assert(t.getLine(0)!.every(cell => cell.codepoint === 0))
    t.write('after'); assert.equal(t.getLine(0)![0].codepoint, 97)
  } finally { t.free() }
})

test('transmit, place, replace and delete retain image/placement identity and quiet semantics', async () => {
  const { ghostty } = await engine, t = ghostty.createTerminal(20, 6)
  try {
    t.write(command('a=t,f=32,s=1,v=1,i=42,q=2', red))
    assert.equal(t.readResponse(), null); assert.deepEqual(t.getGraphicsPlacements(), [])
    t.write(command('a=p,i=42,p=9,c=2,r=2,C=1,z=-2,q=1'))
    assert.equal(t.readResponse(), null)
    const [first] = t.getGraphicsPlacements()
    assert.equal(first.z, -2); assert.equal(first.destWidth, 16); assert.equal(first.destHeight, 32)
    t.write(command('a=p,i=42,p=9,c=3,r=1,C=1'))
    assert.equal(t.getGraphicsPlacements().length, 1)
    assert.equal(t.getGraphicsPlacements()[0].destWidth, 24)
    t.readResponse()
    t.write(command('a=d,d=i,i=42,p=9'))
    assert.deepEqual(t.getGraphicsPlacements(), [])
    t.write(command('a=p,i=42,C=1'))
    assert.equal(t.readResponse(), '\x1b_Gi=42;OK\x1b\\', 'lowercase deletion retains image data')
    t.write(command('a=d,d=I,i=42'))
    assert.deepEqual(t.getGraphicsPlacements(), [])
    t.write(command('a=p,i=42,q=1'))
    assert.match(t.readResponse() ?? '', /ENOENT/)
    t.write(command('a=p,i=42,q=2')); assert.equal(t.readResponse(), null)
  } finally { t.free() }
})

test('Ghostty owns crop, cell sizing, cursor advancement and tracked scrollback placement', async () => {
  const { ghostty } = await engine, t = ghostty.createTerminal(20, 6)
  try {
    t.setCellSize(10, 20)
    t.write('\x1b[2;3H' + command('a=T,f=32,s=2,v=1,i=42,c=3,r=2,x=1,w=1,X=2,Y=3', Uint8Array.from([...red, ...red])))
    const [p] = t.getGraphicsPlacements()
    assert.equal(p.col, 2); assert.equal(p.row, 1)
    assert.equal(p.destWidth, 30); assert.equal(p.destHeight, 40)
    assert.equal(p.sourceX, 1); assert.equal(p.sourceWidth, 1)
    assert.equal(p.offsetX, 2); assert.equal(p.offsetY, 3)
    assert(t.getCursor().y > 1)
    t.write('\r\n'.repeat(12))
    assert(t.getGraphicsPlacements()[0].row < 0, 'image pin follows text into history')
    t.resize(40, 6)
    assert(t.getGraphicsPlacements().length === 1, 'resize preserves placement')
  } finally { t.free() }
})

test('alternate screens, reset and independent views do not share image storage', async () => {
  const { ghostty } = await engine, t = ghostty.createTerminal(20, 6), sibling = ghostty.createTerminal(20, 6)
  try {
    t.write(transmit())
    assert.deepEqual(sibling.getGraphicsPlacements(), [])
    t.write('\x1b[?1049h')
    assert.deepEqual(t.getGraphicsPlacements(), [])
    t.write(transmit(',i=7'))
    assert.equal(t.getGraphicsPlacements()[0].id, 7)
    t.write('\x1b[?1049l')
    assert.equal(t.getGraphicsPlacements()[0].id, 42)
    t.write('\x1bc')
    assert.deepEqual(t.getGraphicsPlacements(), [])
  } finally { t.free(); sibling.free() }
})

test('unsupported transports and placements fail explicitly; malformed image data cannot become pixels', async () => {
  const { ghostty } = await engine, t = ghostty.createTerminal(20, 6)
  try {
    for (const medium of ['f', 't', 's']) {
      t.write(command(`a=q,i=42,t=${medium},f=32,s=1,v=1`, new TextEncoder().encode('/etc/passwd')))
      assert.match(t.readResponse() ?? '', /unsupported|ENOTSUP/i)
    }
    for (const [control, data] of [
      ['f=32,s=1,v=1', new Uint8Array()],
      ['f=100', red],
      ['f=32,s=10001,v=1', red],
      ['f=32,s=1,v=1,o=z', red],
    ] as const) {
      t.write(command(`a=T,i=42,${control}`, data))
      const response = t.readResponse()
      assert(response, 'invalid image data must produce an error reply')
      assert.doesNotMatch(response, /;OK/)
      assert.deepEqual(t.getGraphicsPlacements(), [])
    }
    t.write(transmit()); t.readResponse()
    for (const control of ['U=1', 'P=42', 'c=4294967295']) {
      t.write(command(`a=p,i=42,${control}`))
      assert.match(t.readResponse() ?? '', /ENOTSUP|EINVAL/)
    }
    t.write('\x1b[6n'); assert.equal(t.readResponse(), '\x1b[1;1R')
  } finally { t.free() }
})

test('retransmission changes the renderer cache revision even when image ID and dimensions match', async () => {
  const { ghostty } = await engine, t = ghostty.createTerminal(20, 6)
  try {
    t.write(transmit())
    const revision = t.getGraphicsPlacements()[0].revision
    t.write(command('a=T,f=32,s=1,v=1,i=42,C=1', Uint8Array.of(0, 255, 0, 255)))
    const p = t.getGraphicsPlacements()[0]
    assert.notEqual(p.revision, revision)
    assert.deepEqual(p.pixels, Uint8Array.of(0, 255, 0, 255))
  } finally { t.free() }
})

test('replacement placements release old pins and stay bounded at the placement limit', async () => {
  const { ghostty } = await engine, t = ghostty.createTerminal(20, 6)
  const memory = (ghostty as unknown as { memory: WebAssembly.Memory }).memory
  try {
    t.write(command('a=t,f=32,s=1,v=1,i=42,q=2', red))
    for (let i = 1; i <= 1024; i++) t.write(command(`a=p,i=42,p=${i},C=1,q=2`))
    assert.equal(t.getGraphicsPlacements().length, 1024)
    t.write(command('a=p,i=42,p=1025,C=1'))
    assert.match(t.readResponse() ?? '', /placement limit/)
    t.write(command('a=p,i=42,p=1,C=1'))
    assert.equal(t.readResponse(), '\x1b_Gi=42,p=1;OK\x1b\\')
    for (let i = 0; i < 300; i++) t.write(command('a=p,i=42,p=1,C=1,q=2'))
    const plateau = memory.buffer.byteLength
    for (let i = 0; i < 20000; i++) t.write(command('a=p,i=42,p=1,C=1,q=2'))
    assert.equal(memory.buffer.byteLength, plateau, 'replacing a placement must not leak tracked screen pins')
  } finally { t.free() }
})

test('oversized APC input is discarded and the next command can still render', async () => {
  const { ghostty } = await engine, t = ghostty.createTerminal(20, 6)
  try {
    t.write('\x1b_Ga=T,f=32,s=1,v=1,i=42;')
    const chunk = 'A'.repeat(16384)
    for (let i = 0; i < 257; i++) t.write(chunk)
    t.write('\x1b\\')
    assert.deepEqual(t.getGraphicsPlacements(), [])
    t.write(transmit())
    assert.deepEqual(t.getGraphicsPlacements()[0].pixels, red)
  } finally { t.free() }
})
