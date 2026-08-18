import type { BrowserShellWorkOSAuthSession } from '../../../shared/workos-auth/contracts'
import { getWorkOSAuthUserDisplayName } from '../../../shared/workos-auth/user'

export type RadiusSentryUserContext = {
  id: string
  email?: string
  username?: string
}

function compactSentryString(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

export function buildRadiusSentryUserContext(
  session: BrowserShellWorkOSAuthSession | null | undefined,
  installId: string,
): RadiusSentryUserContext {
  const fallbackId = compactSentryString(installId) ?? 'unknown-install'
  if (!session?.authenticated || !session.user) {
    return { id: fallbackId }
  }

  const userId = compactSentryString(session.user.id) ?? fallbackId
  const email = compactSentryString(session.user.email)?.toLowerCase()
  const username = compactSentryString(getWorkOSAuthUserDisplayName(session.user))

  return {
    id: userId,
    email,
    username,
  }
}
