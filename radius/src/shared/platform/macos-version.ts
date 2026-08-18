export function parseMacOSMajorVersion(systemVersion: string | null | undefined): number | null {
  const [major] = systemVersion?.trim().split('.') ?? []
  if (!major) return null
  const parsed = Number.parseInt(major, 10)
  return Number.isFinite(parsed) ? parsed : null
}

export function usesExpandedMacOSTitlebarSpacing(macOSMajorVersion: number | null | undefined): boolean {
  return macOSMajorVersion !== null && macOSMajorVersion !== undefined && macOSMajorVersion >= 26
}
