import { createHash, createPublicKey, verify } from 'node:crypto'
function fields(bytes: Buffer): Map<number, Buffer[]> {
  const out = new Map<number, Buffer[]>()
  let cursor = 0
  const integer = () => {
    let value = 0,
      shift = 0
    for (;;) {
      if (cursor >= bytes.length || shift > 49)
        throw new Error('Invalid CRX header')
      const byte = bytes[cursor++]
      value += (byte & 127) * 2 ** shift
      if (!(byte & 128)) return value
      shift += 7
    }
  }
  while (cursor < bytes.length) {
    const tag = integer(),
      wire = tag & 7,
      field = tag >>> 3
    if (wire === 0) {
      integer()
      continue
    }
    if (wire !== 2) throw new Error('Unsupported CRX header')
    const length = integer()
    if (cursor + length > bytes.length) throw new Error('Incomplete CRX header')
    const value = bytes.subarray(cursor, (cursor += length))
    out.set(field, [...(out.get(field) ?? []), value])
  }
  return out
}
function extensionID(key: Buffer): string {
  return createHash('sha256')
    .update(key)
    .digest('hex')
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (digit) =>
      String.fromCharCode(97 + parseInt(digit, 16)),
    )
}
/** Verifies the requested extension's signed package before any code is loaded. */
export function verifyExtensionPackage(
  bytes: Buffer,
  id: string,
): { zip: Buffer; key: Buffer } {
  if (
    bytes.length < 12 ||
    bytes.subarray(0, 4).toString() !== 'Cr24' ||
    !/^[a-p]{32}$/.test(id)
  )
    throw new Error('Invalid extension package')
  const version = bytes.readUInt32LE(4)
  if (version === 2) {
    if (bytes.length < 16) throw new Error('Incomplete extension package')
    const keySize = bytes.readUInt32LE(8),
      sigSize = bytes.readUInt32LE(12),
      start = 16 + keySize + sigSize
    if (start >= bytes.length) throw new Error('Incomplete extension package')
    const key = bytes.subarray(16, 16 + keySize),
      zip = bytes.subarray(start)
    if (
      extensionID(key) !== id ||
      !verify(
        'sha1',
        zip,
        createPublicKey({ key, format: 'der', type: 'spki' }),
        bytes.subarray(16 + keySize, start),
      )
    )
      throw new Error('Extension signature mismatch')
    return { key, zip }
  }
  if (version !== 3) throw new Error('Unsupported extension package')
  const headerSize = bytes.readUInt32LE(8),
    start = 12 + headerSize
  if (start >= bytes.length) throw new Error('Incomplete extension package')
  const header = fields(bytes.subarray(12, start)),
    signed = header.get(10000)?.[0],
    zip = bytes.subarray(start)
  if (!signed) throw new Error('Missing extension signature')
  const signedID = fields(signed).get(1)?.[0]
  const expectedID = Buffer.from(
    id.replace(/[a-p]/g, (c) => (c.charCodeAt(0) - 97).toString(16)),
    'hex',
  )
  if (!signedID?.equals(expectedID))
    throw new Error('Extension signed identity mismatch')
  const size = Buffer.alloc(4)
  size.writeUInt32LE(signed.length)
  const payload = Buffer.concat([
    Buffer.from('CRX3 SignedData\0'),
    size,
    signed,
    zip,
  ])
  for (const proof of [...(header.get(2) ?? []), ...(header.get(3) ?? [])]) {
    const values = fields(proof),
      key = values.get(1)?.[0],
      signature = values.get(2)?.[0]
    if (!key || !signature || extensionID(key) !== id) continue
    if (
      verify(
        'sha256',
        payload,
        createPublicKey({ key, format: 'der', type: 'spki' }),
        signature,
      )
    )
      return { key, zip }
  }
  throw new Error('Extension signature mismatch')
}
