const DEFAULT_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS = 5_000

type SecureJsonStoreCryptoOperation = 'encrypt' | 'decrypt'

type SecureJsonStoreTimeoutOptions = {
  fileName: string
  operation: SecureJsonStoreCryptoOperation
  timeoutMs?: number
}

export class SecureJsonStoreTimeoutError extends Error {
  constructor(operation: SecureJsonStoreCryptoOperation, fileName: string, timeoutMs: number) {
    super(`Secure JSON store ${operation} timed out after ${timeoutMs}ms for ${fileName}`)
    this.name = 'SecureJsonStoreTimeoutError'
  }
}

export function readSecureJsonStoreCryptoTimeoutMs(): number {
  const raw = process.env.SOL_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS?.trim()
  if (!raw) return DEFAULT_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : DEFAULT_SECURE_JSON_STORE_CRYPTO_TIMEOUT_MS
}

export function withSecureJsonStoreTimeout<T>(
  operationPromise: Promise<T>,
  options: SecureJsonStoreTimeoutOptions,
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? readSecureJsonStoreCryptoTimeoutMs()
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
