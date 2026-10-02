const LEGACY_DISABLED_BLINK_FEATURES = ['ExtendedShapeCache'] as const

export function localElectronDisabledBlinkFeatures(chromiumVersion: string | undefined): readonly string[] {
  const major = Number(chromiumVersion?.split('.')[0])
  if (!Number.isInteger(major) || major <= 0 || major >= 151) return []
  // Chromium removed this runtime flag in M151 (76b78802f5b54). Passing it
  // to newer builds only emits an unknown-feature error in every renderer.
  // Retain the shape-cache DCHECK workaround for the older local lanes.
  return LEGACY_DISABLED_BLINK_FEATURES
}
