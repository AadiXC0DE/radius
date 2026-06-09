import type { BrowserShellWorkOSAuthUser } from './contracts'

export function getWorkOSAuthUserDisplayName(user: BrowserShellWorkOSAuthUser | null): string {
  if (!user) return ''

  const name = [user.firstName, user.lastName]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ')

  return name || user.email
}
