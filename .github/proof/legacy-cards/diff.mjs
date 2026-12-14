import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
function decode(path) {
  const buf = readFileSync(path)
  let pos = 8, width, height, ct, chunks = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('ascii', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); ct = data[9] }
    if (type === 'IDAT') chunks.push(data)
    pos += 12 + len
  }
  const bpp = ct === 6 ? 4 : 3, stride = width * bpp
  const raw = inflateSync(Buffer.concat(chunks)), out = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y > 0 ? out[(y - 1) * stride + x] : 0
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0
      let v = line[x]
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c }
      out[y * stride + x] = v & 255
    }
  }
  return { width, height, bpp, out }
}
const [a, b] = [decode(process.argv[2]), decode(process.argv[3])]
if (a.width !== b.width || a.height !== b.height) { console.log('size differs', a.width, a.height, b.width, b.height); process.exit() }
const cutY = Number(process.argv[4] ?? 1e9)
let minX = 1e9, minY = 1e9, maxX = -1, maxY = -1, n = 0
for (let y = 0; y < Math.min(a.height, cutY); y++) for (let x = 0; x < a.width; x++) {
  const i = (y * a.width + x) * a.bpp
  if (a.out[i] !== b.out[i] || a.out[i + 1] !== b.out[i + 1] || a.out[i + 2] !== b.out[i + 2]) { n++; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y) }
}
console.log(process.argv[2].split('/').pop(), `${a.width}x${a.height}`, n ? `${n} px differ in box x=${minX}-${maxX} y=${minY}-${maxY}` : 'no pixel differences')
