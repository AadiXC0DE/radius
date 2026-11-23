/** Synthetic SNSS/Chromium JSON fixtures; no browser profiles or secrets are accessed. */
export const i32 = (...values: number[]): Buffer => {
  const result = Buffer.alloc(values.length * 4)
  values.forEach((value, index) => result.writeInt32LE(value, index * 4))
  return result
}
export const token = (high = 1n, low = 2n): Buffer => {
  const result = Buffer.alloc(16)
  result.writeBigUInt64LE(high); result.writeBigUInt64LE(low, 8)
  return result
}
export const double = (value: number): Buffer => { const data = Buffer.alloc(8); data.writeDoubleLE(value); return data }
export const string = (value: string, wide = false): Buffer => {
  const data = Buffer.from(value, wide ? 'utf16le' : 'utf8')
  return Buffer.concat([i32(wide ? value.length : data.length), data, Buffer.alloc((4 - data.length % 4) % 4)])
}
export const pickle = (...parts: Buffer[]): Buffer => {
  const data = Buffer.concat(parts)
  return Buffer.concat([i32(data.length), data])
}
export const record = (id: number, payload = Buffer.alloc(0)): Buffer => Buffer.concat([Buffer.from([id]), payload])
export const navigation = (id: number, index: number, url: string, title = ''): Buffer => record(6, pickle(i32(id, index), string(url), string(title, true)))
export const session = (records: Buffer[], version = 3): Buffer => Buffer.concat([
  Buffer.from('SNSS'), i32(version), ...records.map(record => {
    const length = Buffer.alloc(version === 5 ? 4 : 2)
    if (version === 5) length.writeUInt32LE(record.length)
    else length.writeUInt16LE(record.length)
    return Buffer.concat([length, record])
  }),
])
export const tab = (id: number, window = 10, position = 0, url = 'https://duplicate.example/'): Buffer[] => [
  record(0, i32(window, id)), record(9, i32(window, 0)), record(2, i32(id, position)),
  navigation(id, 0, url, `Tab ${id}`), record(7, i32(id, 0)),
]
export const marker = (): Buffer => record(255)
export const bookmarkFile = (urls = ['https://duplicate.example/', 'https://duplicate.example/']): unknown => ({
  version: 1,
  roots: {
    bookmark_bar: { type: 'folder', id: '1', name: 'Same name', children: urls.map((url, index) => ({ type: 'url', id: `${index + 10}`, name: 'Duplicate', url })) },
    other: { type: 'folder', id: '2', name: 'Same name', children: [] },
  },
})
