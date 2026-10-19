import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { BrowserShellWorkOSAuthSession } from '../../src/shared/workos-auth/contracts.ts'
import { buildRadiusSentryUserContext } from '../../src/main/lib/observability/sentry-user-context.ts'
import { createSentryUserSynchronizer } from '../../src/main/lib/observability/sentry-user-sync.ts'

const MAIN_PROCESS_SOURCE = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')

function workOSSession(
  user: Partial<NonNullable<BrowserShellWorkOSAuthSession['user']>>,
): BrowserShellWorkOSAuthSession {
  return {
    authenticated: true,
    user: {
      id: 'user_123',
      email: 'Ada@Example.COM',
      firstName: 'Ada',
      lastName: 'Lovelace',
      ...user,
    } as NonNullable<BrowserShellWorkOSAuthSession['user']>,
    expiresAt: Date.now() + 60_000,
    sessionId: 'session_123',
    pendingEmailVerification: null,
  }
}

test('Sentry user context prefers authenticated WorkOS identity', () => {
  assert.deepEqual(
    buildRadiusSentryUserContext(workOSSession({}), 'install_123'),
    {
      id: 'user_123',
      email: 'ada@example.com',
      username: 'Ada Lovelace',
    },
  )
})

test('Sentry user context falls back to install id when signed out', () => {
  assert.deepEqual(
    buildRadiusSentryUserContext({
      authenticated: false,
      user: null,
      expiresAt: null,
      sessionId: null,
      pendingEmailVerification: null,
    }, 'install_123'),
    { id: 'install_123' },
  )
})

test('Sentry user context keeps an anonymous fallback id for malformed sessions', () => {
  assert.deepEqual(
    buildRadiusSentryUserContext(workOSSession({ id: '  ', firstName: '', lastName: '', email: 'User@Example.com' }), 'install_123'),
    {
      id: 'install_123',
      email: 'user@example.com',
      username: 'User@Example.com',
    },
  )
})

test('Sentry user sync ignores stale WorkOS session reads', async () => {
  const sessionReads: Array<(session: BrowserShellWorkOSAuthSession) => void> = []
  const sentryUsers: unknown[] = []
  const diagnosticUsers: Array<{ id: string; verified: boolean }> = []
  const syncSentryUser = createSentryUserSynchronizer({
    getInstallId: () => 'install_123',
    onUserChanged: (user, verified) => diagnosticUsers.push({ id: user.id, verified }),
    getWorkOSAuthSession: () => new Promise<BrowserShellWorkOSAuthSession>((resolve) => {
      sessionReads.push(resolve)
    }),
    withSentryMain: (fn) => {
      fn({
        setTag: () => undefined,
        setUser: (user) => sentryUsers.push(user),
      })
    },
  })

  const staleSync = syncSentryUser()
  const latestSync = syncSentryUser()

  assert.equal(sessionReads.length, 2)
  sessionReads[1]({
    authenticated: false,
    user: null,
    expiresAt: null,
    sessionId: null,
    pendingEmailVerification: null,
  })
  await latestSync
  assert.deepEqual(sentryUsers.at(-1), { id: 'install_123' })

  sessionReads[0](workOSSession({ id: 'stale_user', email: 'stale@example.com' }))
  await staleSync

  assert.deepEqual(sentryUsers.at(-1), { id: 'install_123' })
  assert.equal(
    sentryUsers.some((user) => typeof user === 'object' && user !== null && 'id' in user && user.id === 'stale_user'),
    false,
  )
  assert.deepEqual(diagnosticUsers, [
    { id: 'install_123', verified: false },
    { id: 'install_123', verified: false },
    { id: 'install_123', verified: true },
  ])
})

test('main process resyncs Sentry user context after WorkOS auth changes', () => {
  assert.match(
    MAIN_PROCESS_SOURCE,
    /registerWorkOSAuthIpcHandlers\(\{\s*openAuthWindow: openWorkOSAuthPagePopup,\s*onChanged:\s*\(\) => \{[\s\S]*?void syncSentryUser\(\)[\s\S]*?\n {4}\},\s*\}\)/,
  )
})
