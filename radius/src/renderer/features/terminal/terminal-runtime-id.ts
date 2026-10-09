/** Cross-document view/split identities, not persisted terminal ordinals. */
export function createTerminalRuntimeId(): string {
  const crypto = globalThis.crypto
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID()
  // Unlike randomUUID, getRandomValues is also exposed on non-secure internal
  // pages. Retain 128 bits of randomness without changing scheme privileges.
  if (!crypto?.getRandomValues) throw new Error('Terminal requires random value generation')
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}
