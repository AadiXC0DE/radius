import type { BrowserShellWorkOSAuthSession } from '../../../shared/workos-auth/contracts'

export type SolSentryUserContext = {
  id: string
  email?: string
  username?: string
}

function compactSentryString(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

export function buildSolSentryUserContext(
  session: BrowserShellWorkOSAuthSession | null | undefined,
  installId: string,
): SolSentryUserContext {
  const fallbackId = compactSentryString(installId) ?? 'unknown-install'
  if (!session?.authenticated || !session.user) {
    return { id: fallbackId }
  }

  const userId = compactSentryString(session.user.id) ?? fallbackId
  return { id: userId }
}
