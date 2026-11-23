import { createDecipheriv } from 'node:crypto'
import { readChromiumSession, chromiumSessionForImport } from '@inspector/profile-extractor'
import type { DiscoveredBrowserImportProfile } from '@shared/profiles/contracts'
import { deriveChromiumMacSecret } from './chromium-secret-codec'
import { getChromiumSafeStoragePassword } from './chromium-safe-storage'
import { isExpectedProfileExtractorWarning, toRadiusImportedTabsSnapshot } from './lib/profile-extractor-radius-adapter'

/** macOS v10 CBC is not authenticated; the reader additionally checks record
 * framing and the initial-state marker. Other cipher formats are never guessed. */
export function decryptChromiumSessionRecord(record: Buffer, secret: Buffer): Buffer | null {
  if (record.subarray(0, 3).toString('ascii') !== 'v10' || record.length <= 3 || (record.length - 3) % 16 !== 0) return null
  try {
    const decipher = createDecipheriv('aes-128-cbc', secret, Buffer.alloc(16, 0x20))
    return Buffer.concat([decipher.update(record.subarray(3)), decipher.final()])
  } catch { return null }
}

/** Caller must obtain explicit unlock consent before invoking this function. */
export async function unlockChromiumImportTabs(profile: DiscoveredBrowserImportProfile, authorizedKey?: Buffer): Promise<DiscoveredBrowserImportProfile> {
  if (profile.browser !== 'chrome' && profile.browser !== 'brave') return profile
  // Copy the caller's run-scoped key: cleanup must not zero a key used by other stores.
  const secret = authorizedKey ? Buffer.from(authorizedKey)
    : deriveChromiumMacSecret(await getChromiumSafeStoragePassword(profile.browser))
  try {
    const read = readChromiumSession(profile.profilePath, { decryptRecord: record => decryptChromiumSessionRecord(record, secret) })
    if (!read.value) return { ...profile, warnings: [...profile.warnings, ...read.warnings.map(entry => entry.message)] }
    const mapped = chromiumSessionForImport(read.value)
    const unlocked = [...read.warnings, ...mapped.warnings]
    return { ...profile, pendingImportedTabsSnapshot: toRadiusImportedTabsSnapshot(mapped.snapshot),
      warnings: [...profile.warnings.filter(message => !/chromium-session-(locked|older-fallback)/.test(message)), ...unlocked.map(entry => entry.message)],
      expectedWarnings: [...(profile.expectedWarnings ?? []), ...unlocked.filter(isExpectedProfileExtractorWarning).map(entry => entry.message)] }
  } finally { secret.fill(0) }
}
