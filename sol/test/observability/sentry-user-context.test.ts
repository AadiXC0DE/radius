import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { BrowserShellWorkOSAuthSession } from '../../src/shared/workos-auth/contracts.ts'
import { buildSolSentryUserContext } from '../../src/main/lib/observability/sentry-user-context.ts'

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
    buildSolSentryUserContext(workOSSession({}), 'install_123'),
    {
      id: 'user_123',
      email: 'ada@example.com',
      username: 'Ada Lovelace',
    },
  )
})

test('Sentry user context falls back to install id when signed out', () => {
  assert.deepEqual(
    buildSolSentryUserContext({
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
    buildSolSentryUserContext(workOSSession({ id: '  ', firstName: '', lastName: '', email: 'User@Example.com' }), 'install_123'),
    {
      id: 'install_123',
      email: 'user@example.com',
      username: 'User@Example.com',
    },
  )
})

test('main process resyncs Sentry user context after WorkOS auth changes', () => {
  assert.match(
    MAIN_PROCESS_SOURCE,
    /registerWorkOSAuthIpcHandlers\(\{\s*onChanged:\s*\(\) => \{\s*void syncSentryUser\(\)/,
  )
})
