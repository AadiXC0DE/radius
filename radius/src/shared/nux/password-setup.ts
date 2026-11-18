export type NuxPasswordSetupAction = {
  type: 'password-setup'
  sessionId: string
  // show-choices/later remain aliases for older native navigation callers.
  operation: 'show' | 'back' | 'show-choices' | 'later' | 'continue'
    | 'choose-file' | 'confirm-import' | 'cancel-import' | 'skip'
}

/** This release has no production canonical import backend. Do not widen these
 * literal states based on a provider report or a profile-store import API. */
export type ApplePasswordImportSnapshot = {
  source: 'apple-passwords'
  destination: 'radius-library'
  state: 'unavailable'
  reason: 'canonical-import-unavailable'
  canChooseFile: false
  canConfirmImport: false
  message: string
  detail: string
}

/** Presentation metadata only. No credentials, source paths, provider tokens,
 * raw errors, or file handles cross this boundary. */
export type NuxPasswordSetupSnapshot = {
  schemaVersion: 2
  sessionId: string
  revision: number
  view: 'apple-import' | 'import-summary'
  busy: boolean
  canContinue: boolean
  appleImport: ApplePasswordImportSnapshot
  importSummary: { message: string; detail: string }
  error: string
}

export function parseNuxPasswordSetupAction(value: unknown): NuxPasswordSetupAction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.type !== 'password-setup' || typeof record.sessionId !== 'string'
    || record.sessionId.length === 0 || record.sessionId.length > 128) return null
  if (record.operation === 'show' || record.operation === 'back' || record.operation === 'show-choices'
    || record.operation === 'later' || record.operation === 'continue' || record.operation === 'skip'
    || record.operation === 'choose-file' || record.operation === 'confirm-import' || record.operation === 'cancel-import') {
    // Reconstruct the request: never forward a supplied path, file, or credential.
    return { type: 'password-setup', sessionId: record.sessionId, operation: record.operation }
  }
  return null
}
