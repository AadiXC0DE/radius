type PlaintextFallbackOptions = {
  env?: NodeJS.ProcessEnv
  isPackaged: boolean
}

const ENABLED_VALUES = new Set(['1', 'true', 'yes', 'on'])
const DISABLED_VALUES = new Set(['0', 'false', 'no', 'off'])

export function secureJsonStoreBufferLooksPlaintext(buffer: Buffer): boolean {
  for (const byte of buffer) {
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) {
      continue
    }
    return byte === 0x7b
  }
  return false
}

export function shouldAllowSecureJsonStorePlaintextFallback({
  env = process.env,
  isPackaged,
}: PlaintextFallbackOptions): boolean {
  const raw = env.SOL_SECURE_JSON_STORE_ALLOW_PLAINTEXT_FALLBACK?.trim().toLowerCase()
  if (raw && ENABLED_VALUES.has(raw)) return true
  if (raw && DISABLED_VALUES.has(raw)) return false
  return !isPackaged
}
