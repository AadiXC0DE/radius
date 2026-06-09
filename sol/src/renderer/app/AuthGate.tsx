import * as React from 'react'

import type {
  BrowserShellWorkOSAuthPasswordResult,
  BrowserShellWorkOSAuthSession,
} from '@shared/workos-auth/contracts'

const CHECKING_SESSION: BrowserShellWorkOSAuthSession = {
  authenticated: false,
  user: null,
  expiresAt: null,
  sessionId: null,
}

type PendingAction = 'login' | 'signup' | 'verify' | 'google' | 'hosted' | null
type AuthMode = 'login' | 'signup'

function resultError(result: BrowserShellWorkOSAuthPasswordResult): string {
  if (result.success) return ''
  if (result.reason === 'email-verification-required') {
    return result.error || 'Enter the verification code WorkOS sent to your email.'
  }
  return result.error
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [session, setSession] = React.useState<BrowserShellWorkOSAuthSession>(CHECKING_SESSION)
  const [checking, setChecking] = React.useState(true)
  const [mode, setMode] = React.useState<AuthMode>('login')
  const [pending, setPending] = React.useState<PendingAction>(null)
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [verificationCode, setVerificationCode] = React.useState('')
  const [verification, setVerification] = React.useState<{
    pendingAuthenticationToken: string
    email?: string
  } | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    let mounted = true
    void window.browserShell.auth.getSession()
      .then((nextSession) => {
        if (!mounted) return
        setSession(nextSession)
      })
      .catch((caught) => {
        if (!mounted) return
        setError(caught instanceof Error ? caught.message : String(caught))
      })
      .finally(() => {
        if (mounted) setChecking(false)
      })

    const unsubscribe = window.browserShell.auth.onChanged((nextSession) => {
      setSession(nextSession)
      if (nextSession.authenticated) {
        setError(null)
        setVerification(null)
        setVerificationCode('')
        setPassword('')
      }
    })

    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  const acceptPasswordResult = React.useCallback((result: BrowserShellWorkOSAuthPasswordResult) => {
    if (result.success) {
      setSession(result.session)
      setError(null)
      setVerification(null)
      setVerificationCode('')
      setPassword('')
      return
    }

    if (result.reason === 'email-verification-required') {
      setVerification({
        pendingAuthenticationToken: result.pendingAuthenticationToken,
        email: result.email,
      })
      setVerificationCode('')
      setError(resultError(result))
      return
    }

    setError(resultError(result))
  }, [])

  const startPasswordAuth = React.useCallback(async (nextMode: AuthMode) => {
    const trimmedEmail = email.trim()
    if (!trimmedEmail || !password) {
      setError('Enter your email and password.')
      return
    }

    setPending(nextMode)
    setError(null)
    setVerification(null)
    setVerificationCode('')

    try {
      const request = { email: trimmedEmail, password }
      const result = nextMode === 'signup'
        ? await window.browserShell.auth.passwordSignUp(request)
        : await window.browserShell.auth.passwordSignIn(request)
      acceptPasswordResult(result)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Sol could not continue with those credentials.')
    } finally {
      setPending(null)
    }
  }, [acceptPasswordResult, email, password])

  const verifyEmail = React.useCallback(async () => {
    const code = verificationCode.trim()
    if (!verification || !code) {
      setError('Enter the verification code from your email.')
      return
    }

    setPending('verify')
    setError(null)
    try {
      const result = await window.browserShell.auth.verifyEmail({
        pendingAuthenticationToken: verification.pendingAuthenticationToken,
        code,
      })
      acceptPasswordResult(result)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Sol could not verify that code.')
    } finally {
      setPending(null)
    }
  }, [acceptPasswordResult, verification, verificationCode])

  const openHostedAuthKit = React.useCallback(async (screenHint: AuthMode = mode) => {
    setPending('hosted')
    setError(null)
    try {
      const result = await window.browserShell.auth.signIn({
        provider: 'authkit',
        screenHint: screenHint === 'signup' ? 'sign-up' : 'sign-in',
        loginHint: email.trim() || verification?.email,
      })
      if (!result.success) setError(result.error)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Sol could not open AuthKit.')
    } finally {
      setPending(null)
    }
  }, [email, mode, verification?.email])

  const openGoogle = React.useCallback(async () => {
    setPending('google')
    setError(null)
    try {
      const result = await window.browserShell.auth.signIn({
        provider: 'GoogleOAuth',
        loginHint: email.trim() || undefined,
      })
      if (!result.success) setError(result.error)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Sol could not open Google sign-in.')
    } finally {
      setPending(null)
    }
  }, [email])

  if (session.authenticated) return <>{children}</>

  const isPending = pending !== null
  const isVerifyingEmail = verification !== null
  const primaryLabel = checking
    ? 'Checking session...'
    : isPending
      ? pending === 'verify'
        ? 'Verifying...'
        : pending === 'signup'
          ? 'Creating account...'
          : 'Signing in...'
      : isVerifyingEmail
        ? 'Verify email'
        : mode === 'signup'
          ? 'Create account'
          : 'Sign in'

  return (
    <main className="sol-auth-gate" data-brand="sol" aria-busy={checking || isPending}>
      <section
        className="sol-auth-gate__panel"
        role="dialog"
        aria-modal="true"
        aria-label="Sol sign in"
      >
        <div className="sol-auth-gate__mark-shell" aria-hidden="true">
          <span className="sol-logo-mask sol-auth-gate__mark" />
        </div>

        <form
          className="sol-auth-gate__form"
          onSubmit={(event) => {
            event.preventDefault()
            if (isVerifyingEmail) {
              void verifyEmail()
            } else {
              void startPasswordAuth(mode)
            }
          }}
        >
          {isVerifyingEmail ? (
            <div className="sol-auth-gate__fields">
              <p className="sol-auth-gate__hint">
                Enter the verification code WorkOS sent to {verification.email ?? 'your email'}.
              </p>
              <label className="sol-auth-gate__field">
                <span>Code</span>
                <input
                  autoComplete="one-time-code"
                  disabled={checking || isPending}
                  inputMode="numeric"
                  name="verification-code"
                  onChange={(event) => setVerificationCode(event.currentTarget.value)}
                  placeholder="Code"
                  type="text"
                  value={verificationCode}
                />
              </label>
            </div>
          ) : (
            <div className="sol-auth-gate__fields">
              <label className="sol-auth-gate__field">
                <span>Email</span>
                <input
                  autoComplete="email"
                  disabled={checking || isPending}
                  name="email"
                  onChange={(event) => setEmail(event.currentTarget.value)}
                  placeholder="Email"
                  type="email"
                  value={email}
                />
              </label>
              <label className="sol-auth-gate__field">
                <span>Password</span>
                <input
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  disabled={checking || isPending}
                  name="password"
                  onChange={(event) => setPassword(event.currentTarget.value)}
                  placeholder="Password"
                  type="password"
                  value={password}
                />
              </label>
            </div>
          )}

          <div className="sol-auth-gate__actions">
            <button
              type="submit"
              className="sol-auth-gate__primary"
              disabled={checking || isPending}
            >
              {primaryLabel}
            </button>
            <button
              type="button"
              className="sol-auth-gate__secondary"
              disabled={checking || isPending}
              onClick={() => {
                if (isVerifyingEmail) {
                  setVerification(null)
                  setVerificationCode('')
                  setError(null)
                  return
                }
                setMode((current) => current === 'signup' ? 'login' : 'signup')
                setError(null)
              }}
            >
              {isVerifyingEmail ? 'Use another email' : mode === 'signup' ? 'I have an account' : 'Create account'}
            </button>
          </div>

          {!isVerifyingEmail ? (
            <div className="sol-auth-gate__oauth-row" aria-label="Additional sign in options">
              <button
                type="button"
                className="sol-auth-gate__oauth-button"
                disabled={checking || isPending}
                onClick={() => {
                  void openGoogle()
                }}
              >
                <span aria-hidden="true">G</span>
                <span>Google</span>
              </button>
              <button
                type="button"
                className="sol-auth-gate__oauth-button"
                disabled={checking || isPending}
                onClick={() => {
                  void openHostedAuthKit(mode)
                }}
              >
                <span>AuthKit</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="sol-auth-gate__oauth-button"
              disabled={checking || isPending}
              onClick={() => {
                void openHostedAuthKit('login')
              }}
            >
              Continue in browser
            </button>
          )}
        </form>

        {error ? (
          <p className="sol-auth-gate__error" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    </main>
  )
}
