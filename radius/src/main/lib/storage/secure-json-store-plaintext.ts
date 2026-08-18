type PlaintextReadOptions = {
  env?: NodeJS.ProcessEnv
  isPackaged: boolean
}

const ENABLED_VALUES = new Set(['1', 'true', 'yes', 'on'])

export function secureJsonStoreBufferLooksPlaintext(buffer: Buffer): boolean {
  for (const byte of buffer) {
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) {
      continue
    }
    return byte === 0x7b
  }
  return false
}

export function shouldAllowSecureJsonStorePlaintextRead({
  env = process.env,
  isPackaged,
}: PlaintextReadOptions): boolean {
  if (!isPackaged) return true

  const raw = env.RADIUS_SECURE_JSON_STORE_ALLOW_PACKAGED_PLAINTEXT_READ?.trim().toLowerCase()
  return Boolean(raw && ENABLED_VALUES.has(raw))
}
