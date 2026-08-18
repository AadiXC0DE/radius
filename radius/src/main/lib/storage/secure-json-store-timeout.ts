import { SecureJsonStoreTransientCryptoError } from './secure-json-store-errors.ts'

type SecureJsonStoreCryptoOperation = 'availability' | 'encrypt' | 'decrypt'

// Decrypt (reading persisted state back) gets a much longer budget than
// encrypt: the first decrypt after an auto-update relaunch can stall while
// macOS re-verifies the replaced bundle's code signature before honoring its
// Keychain ACL (ISSUE-0 field Sentry: crypto-timeout at ~5s discarded a valid
// WorkOS session). Giving up on a read is indistinguishable from "no state"
// to callers, so it must outlast that verification window. Availability and
// encrypt stay short: they run during interactive flows (sign-in) and save
// cannot safely fall back to plaintext.
const DEFAULT_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS: Record<SecureJsonStoreCryptoOperation, number> = {
  availability: 5_000,
  encrypt: 5_000,
  decrypt: 30_000,
}

type SecureJsonStoreTimeoutOptions = {
  fileName: string
  operation: SecureJsonStoreCryptoOperation
  timeoutMs?: number
}

export class SecureJsonStoreTimeoutError extends SecureJsonStoreTransientCryptoError {
  constructor(operation: SecureJsonStoreCryptoOperation, fileName: string, timeoutMs: number) {
    super(`Secure JSON store ${operation} timed out after ${timeoutMs}ms for ${fileName}`)
    this.name = 'SecureJsonStoreTimeoutError'
  }
}

export function readSecureJsonStoreCryptoTimeoutMs(
  operation: SecureJsonStoreCryptoOperation,
): number {
  const raw = process.env.RADIUS_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS?.trim()
  if (!raw) return DEFAULT_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS[operation]
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : DEFAULT_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS[operation]
}

export function withSecureJsonStoreTimeout<T>(
  operationPromise: Promise<T>,
  options: SecureJsonStoreTimeoutOptions,
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? readSecureJsonStoreCryptoTimeoutMs(options.operation)
  if (timeoutMs === 0) return operationPromise

  return new Promise<T>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new SecureJsonStoreTimeoutError(options.operation, options.fileName, timeoutMs))
    }, timeoutMs)
    timer.unref?.()

    operationPromise.then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}
