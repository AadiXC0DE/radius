import type {
  BrowserShellProfileExtensionAccessPolicy,
  BrowserShellProfileRecord,
} from './types'

export const DEFAULT_EXTENSION_ACCESS_POLICY: BrowserShellProfileExtensionAccessPolicy = {
  regular: 'enabled',
  privateBrowsing: 'disabled',
}

export const PRIVATE_EXTENSION_ACCESS_POLICY: BrowserShellProfileExtensionAccessPolicy = {
  regular: 'disabled',
  privateBrowsing: 'disabled',
  privateAllowedExtensionIds: [],
}

function normalizeExtensionIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value
    .map((entry) => String(entry || '').trim())
    .filter(Boolean))]
}

export function resolveProfileExtensionAccessPolicy(
  profile: BrowserShellProfileRecord | null | undefined,
): BrowserShellProfileExtensionAccessPolicy {
  const policy = {
    ...DEFAULT_EXTENSION_ACCESS_POLICY,
    ...(profile?.extensionAccess ?? {}),
  }
  return {
    ...policy,
    privateAllowedExtensionIds: normalizeExtensionIds(policy.privateAllowedExtensionIds),
  }
}

export function privateAllowedExtensionIdsForProfile(
  profile: BrowserShellProfileRecord | null | undefined,
): string[] {
  return resolveProfileExtensionAccessPolicy(profile).privateAllowedExtensionIds ?? []
}

export function profileAllowsExtensionAccess(
  profile: BrowserShellProfileRecord | null | undefined,
): boolean {
  if (!profile) return false
  const policy = resolveProfileExtensionAccessPolicy(profile)
  return profile.offTheRecord === true
    ? policy.privateBrowsing === 'enabled' || privateAllowedExtensionIdsForProfile(profile).length > 0
    : policy.regular === 'enabled'
}

export function profileAllowsExtensionId(
  profile: BrowserShellProfileRecord | null | undefined,
  extensionId: string,
): boolean {
  if (!profile) return false
  const normalizedExtensionId = extensionId.trim()
  if (!normalizedExtensionId) return false
  const policy = resolveProfileExtensionAccessPolicy(profile)
  if (profile.offTheRecord === true) {
    return policy.privateBrowsing === 'enabled' ||
      privateAllowedExtensionIdsForProfile(profile).includes(normalizedExtensionId)
  }
  return policy.regular === 'enabled'
}
