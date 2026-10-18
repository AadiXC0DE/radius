/** Only an explicit engine rejection is safe to rebuild and retry. */
export function isNativeTabRevisionConflict(error: unknown): boolean {
  return Boolean(error && typeof error === 'object'
    && 'code' in error && error.code === 'REVISION_CONFLICT')
}
