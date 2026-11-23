/** Inspect only the top-level metadata.data_type. Payload values are scanned as
 * bytes, never decoded into strings/objects (notably passwords/payment cards).
 * Archive/file bounds and CRC validation belong to the caller. */
export function safariJsonDataType(bytes: Buffer): string | undefined {
  if (bytes.length > 32 * 1024 * 1024) throw new Error('Safari JSON exceeds the metadata inspection limit.')
  let cursor = bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? 3 : 0
  let type: string | undefined
  let metadataSeen = false, typeSeen = false
  const invalid = (): never => { throw new Error('Malformed Safari JSON metadata.') }
  const space = (): void => { while ([0x20, 0x09, 0x0a, 0x0d].includes(bytes[cursor] ?? -1)) cursor++ }
  const take = (byte: number): void => { space(); if (bytes[cursor++] !== byte) invalid() }
  const digit = (byte: number | undefined): boolean => byte !== undefined && byte >= 48 && byte <= 57
  function quoted(): [number, number] {
    space()
    const start = cursor
    if (bytes[cursor++] !== 34) invalid()
    while (cursor < bytes.length) {
      const byte = bytes[cursor++] ?? invalid()
      if (byte === 34) return [start, cursor]
      if (byte < 32) invalid()
      if (byte === 92) {
        const escaped = bytes[cursor++]
        if (escaped === 117) {
          for (let i = 0; i < 4; i++) {
            const hex = bytes[cursor++]
            if (hex === undefined || !(digit(hex) || hex >= 65 && hex <= 70 || hex >= 97 && hex <= 102)) invalid()
          }
        } else if (![34, 92, 47, 98, 102, 110, 114, 116].includes(escaped ?? -1)) invalid()
      }
    }
    return invalid()
  }
  // Bound decoding even for adversarial keys; payload strings are never passed here.
  const text = ([start, end]: [number, number]): string | undefined => end - start <= 256
    ? JSON.parse(bytes.subarray(start, end).toString('utf8')) as string : undefined
  function value(depth: number, mode: 'root' | 'metadata' | 'skip' = 'skip'): void {
    if (depth > 64) invalid()
    space()
    const byte = bytes[cursor]
    if (mode !== 'skip' && byte !== 123) invalid()
    if (byte === 123) {
      cursor++; space()
      if (bytes[cursor] === 125) { cursor++; return }
      while (cursor < bytes.length) {
        const keyRange = quoted(), key = mode === 'skip' ? undefined : text(keyRange)
        take(58)
        if (mode === 'root' && key === 'metadata') {
          if (metadataSeen) invalid()
          metadataSeen = true
          value(depth + 1, 'metadata')
        } else if (mode === 'metadata' && key === 'data_type') {
          if (typeSeen) invalid()
          typeSeen = true
          type = text(quoted())
          if (!type) invalid()
        } else value(depth + 1)
        space()
        if (bytes[cursor] === 125) { cursor++; return }
        take(44)
      }
      invalid()
    }
    if (byte === 91) {
      cursor++; space()
      if (bytes[cursor] === 93) { cursor++; return }
      while (cursor < bytes.length) {
        value(depth + 1); space()
        if (bytes[cursor] === 93) { cursor++; return }
        take(44)
      }
      invalid()
    }
    if (byte === 34) { quoted(); return }
    for (const literal of ['true', 'false', 'null']) {
      if (bytes.subarray(cursor, cursor + literal.length).equals(Buffer.from(literal))) { cursor += literal.length; return }
    }
    if (byte === 45) cursor++
    if (bytes[cursor] === 48) cursor++
    else {
      if (!digit(bytes[cursor]) || bytes[cursor] === 48) invalid()
      while (digit(bytes[cursor])) cursor++
    }
    if (bytes[cursor] === 46) {
      cursor++; if (!digit(bytes[cursor])) invalid()
      while (digit(bytes[cursor])) cursor++
    }
    if (bytes[cursor] === 101 || bytes[cursor] === 69) {
      cursor++; if (bytes[cursor] === 43 || bytes[cursor] === 45) cursor++
      if (!digit(bytes[cursor])) invalid()
      while (digit(bytes[cursor])) cursor++
    }
  }
  value(0, 'root'); space()
  if (cursor !== bytes.length) invalid()
  return type
}

export function inspectSafariJsonType(read: () => Buffer): string | undefined {
  const bytes = read()
  try { return safariJsonDataType(bytes) }
  finally { bytes.fill(0) }
}
