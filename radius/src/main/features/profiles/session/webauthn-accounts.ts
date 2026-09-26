import { app, session } from 'electron'

import { getProfileRegistry, type ProfileRegistry } from '@main/features/profiles/registry/profile-registry'

const configuredSessions = new WeakSet<Electron.Session>()

interface WebAuthnAccount {
  credentialId: string
  userHandle?: string
  name?: string
  displayName?: string
}

interface SelectWebAuthnAccountDetails {
  relyingPartyId: string
  accounts: WebAuthnAccount[]
}

// The Electron fork emits `select-webauthn-account` when a discoverable
// credential ceremony matches more than one account. With no listener the
// ceremony is cancelled, so Radius must answer. Until Radius renders an
// account picker, keep the behaviour users had before the fork honoured the
// event: use the first account the platform authenticator returned.
export function registerWebAuthnAccountSelectionForSession(ses: Electron.Session): void {
  if (configuredSessions.has(ses)) return
  configuredSessions.add(ses)

  ses.on(
    'select-webauthn-account',
    (_event: Electron.Event, details: SelectWebAuthnAccountDetails, callback: (credentialId?: string) => void) => {
      const first = details.accounts?.[0]
      console.info('[radius.main.webauthn] selecting account', {
        relyingPartyId: details.relyingPartyId,
        accountCount: details.accounts?.length ?? 0,
        selected: first?.credentialId ? 'first' : 'none',
      })
      callback(first?.credentialId)
    },
  )
}

export async function registerWebAuthnAccountSelectionForAllProfiles(
  registry: ProfileRegistry = getProfileRegistry(),
): Promise<void> {
  if (!app.isReady()) {
    await app.whenReady()
  }

  for (const profile of registry.listProfiles()) {
    registerWebAuthnAccountSelectionForSession(session.fromPartition(profile.partition))
  }
}
