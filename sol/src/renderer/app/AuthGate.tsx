import * as React from 'react'
import { GithubOriginalIcon, GoogleOriginalIcon } from '@devicon/react'
import { Eye, EyeOff } from 'lucide-react'

import type {
  BrowserShellWorkOSAuthPasswordResult,
  BrowserShellWorkOSAuthSession,
} from '@shared/workos-auth/contracts'

const EMPTY_SESSION: BrowserShellWorkOSAuthSession = {
  authenticated: false,
  user: null,
  expiresAt: null,
  sessionId: null,
}

type PendingAction = 'password' | 'google' | 'github' | 'signup' | null
type AuthMode = 'signin' | 'signup'

function getPasswordAuthErrorMessage(
  result: BrowserShellWorkOSAuthPasswordResult,
  mode: AuthMode,
  email: string,
): string {
  if (result.success) return ''
  if (result.reason === 'email-verification-required') {
    return result.error || 'Check your email for the verification code to finish creating your account.'
  }

  const rawError = result.error.trim()
  const lower = rawError.toLowerCase()
  if (mode === 'signup') {
    if (lower.includes('account already exists')) return rawError
    if (lower.includes('invalid credentials')) {
      return `An account already exists for ${email}. Sign in instead, or use the Google or GitHub button if that is how you created the account.`
    }
    if (lower.includes('stronger password') || lower.includes('password')) {
      return rawError || 'Use a stronger password and try again.'
    }
    return rawError || 'Sol could not create that account. Check your details and try again.'
  }

  if (
    lower.includes('invalid credentials') ||
    lower.includes('invalid email or password')
  ) {
    return 'That email and password do not match. Check your password, or use the provider you used to create the account.'
  }

  return rawError || 'Sol could not sign in with those credentials.'
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [session, setSession] = React.useState<BrowserShellWorkOSAuthSession>(EMPTY_SESSION)
  const [checking, setChecking] = React.useState(true)
  const [pending, setPending] = React.useState<PendingAction>(null)
  const [mode, setMode] = React.useState<AuthMode>('signup')
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [confirmPassword, setConfirmPassword] = React.useState('')
  const [showPassword, setShowPassword] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    let mounted = true
    void window.browserShell.auth.getSession()
      .then((nextSession) => {
        if (mounted) setSession(nextSession)
      })
      .catch((caught) => {
        if (mounted) setError(caught instanceof Error ? caught.message : String(caught))
      })
      .finally(() => {
        if (mounted) setChecking(false)
      })

    const unsubscribe = window.browserShell.auth.onChanged((nextSession) => {
      setSession(nextSession)
      if (nextSession.authenticated) setError(null)
    })

    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  const startPasswordAuth = React.useCallback(async () => {
    const trimmedEmail = email.trim()
    if (!trimmedEmail || !password) {
      setError('Enter your email and password.')
      return
    }
    if (mode === 'signup' && password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    setPending(mode === 'signup' ? 'signup' : 'password')
    setError(null)
    try {
      const request = {
        email: trimmedEmail,
        password,
      }
      const result = mode === 'signup'
        ? await window.browserShell.auth.passwordSignUp(request)
        : await window.browserShell.auth.passwordSignIn(request)
      if (result.success) {
        setSession(result.session)
        setPassword('')
        setConfirmPassword('')
        return
      }

      setError(getPasswordAuthErrorMessage(result, mode, trimmedEmail))
    } catch (caught) {
      setError(caught instanceof Error
        ? caught.message
        : `Sol could not ${mode === 'signup' ? 'create that account' : 'sign in with those credentials'}.`)
    } finally {
      setPending(null)
    }
  }, [confirmPassword, email, mode, password])

  const startHostedAuth = React.useCallback(async (
    nextPending: PendingAction,
    screenHint: 'sign-in' | 'sign-up' = 'sign-in',
  ) => {
    setPending(nextPending)
    setError(null)
    try {
      const result = await window.browserShell.auth.signIn({
        provider: 'authkit',
        screenHint,
        loginHint: email.trim() || undefined,
      })
      if (!result.success) setError(result.error)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Sol could not open sign in.')
    } finally {
      setPending(null)
    }
  }, [email])

  const startGoogleAuth = React.useCallback(async () => {
    setPending('google')
    setError(null)
    try {
      const result = await window.browserShell.auth.signIn({
        provider: 'GoogleOAuth',
        loginHint: email.trim() || undefined,
      })
      if (!result.success) setError(result.error)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Sol could not open Google sign in.')
    } finally {
      setPending(null)
    }
  }, [email])

  if (session.authenticated) return <>{children}</>

  const busy = checking || pending !== null
  const isSignup = mode === 'signup'

  return (
    <main className="sol-auth-gate" data-brand="sol" aria-busy={busy}>
      <section className="sol-auth-gate__form-pane" aria-label="Sol sign in">
        <div className="sol-auth-gate__stack">
          <form
            className="sol-auth-gate__card"
            data-auth-mode={mode}
            onSubmit={(event) => {
              event.preventDefault()
              void startPasswordAuth()
            }}
          >
            <div className="sol-auth-gate__credential-stack">
              <h1 className="sol-auth-gate__title">{isSignup ? 'Create an account' : 'Sign in'}</h1>

              <label className="sol-auth-gate__field">
                <input
                  aria-label="Email"
                  autoComplete="email"
                  disabled={busy}
                  name="email"
                  onChange={(event) => setEmail(event.currentTarget.value)}
                  placeholder=" "
                  type="email"
                  value={email}
                />
                <span>Email</span>
              </label>

              <label className="sol-auth-gate__field">
                <input
                  aria-label="Password"
                  autoComplete={isSignup ? 'new-password' : 'current-password'}
                  disabled={busy}
                  name="password"
                  onChange={(event) => setPassword(event.currentTarget.value)}
                  placeholder=" "
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                />
                <span>Password</span>
                <button
                  type="button"
                  className="sol-auth-gate__password-toggle"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  disabled={busy}
                  onClick={() => setShowPassword((current) => !current)}
                >
                  {showPassword ? (
                    <EyeOff aria-hidden="true" size={17} strokeWidth={1.9} />
                  ) : (
                    <Eye aria-hidden="true" size={17} strokeWidth={1.9} />
                  )}
                </button>
              </label>

              <div
                className="sol-auth-gate__confirm-slot"
                data-visible={isSignup ? 'true' : 'false'}
                aria-hidden={!isSignup}
              >
                <label className="sol-auth-gate__field">
                  <input
                    aria-label="Confirm Password"
                    autoComplete="new-password"
                    disabled={busy || !isSignup}
                    name="confirm-password"
                    onChange={(event) => setConfirmPassword(event.currentTarget.value)}
                    placeholder=" "
                    tabIndex={isSignup ? 0 : -1}
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                  />
                  <span>Confirm Password</span>
                  <button
                    type="button"
                    className="sol-auth-gate__password-toggle"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    disabled={busy || !isSignup}
                    onClick={() => setShowPassword((current) => !current)}
                  >
                    {showPassword ? (
                      <EyeOff aria-hidden="true" size={17} strokeWidth={1.9} />
                    ) : (
                      <Eye aria-hidden="true" size={17} strokeWidth={1.9} />
                    )}
                  </button>
                </label>
              </div>

              <button className="sol-auth-gate__primary" disabled={busy} type="submit">
                {pending === 'signup'
                  ? 'Creating account...'
                  : pending === 'password'
                    ? 'Signing in...'
                    : isSignup ? 'Create an account' : 'Sign in'}
              </button>
            </div>

            <div className="sol-auth-gate__lower">
              <div className="sol-auth-gate__divider" aria-hidden="true">
                <span />
                <strong>OR</strong>
                <span />
              </div>

              <div className="sol-auth-gate__social-row">
                <button
                  className="sol-auth-gate__secondary"
                  disabled={busy}
                  onClick={() => {
                    void startGoogleAuth()
                  }}
                  type="button"
                >
                  <GoogleOriginalIcon className="sol-auth-gate__provider-icon" aria-hidden="true" />
                  {pending === 'google' ? 'Opening...' : 'Google'}
                </button>

                <button
                  className="sol-auth-gate__secondary"
                  disabled={busy}
                  onClick={() => {
                    void startHostedAuth('github')
                  }}
                  type="button"
                >
                  <GithubOriginalIcon className="sol-auth-gate__provider-icon" aria-hidden="true" />
                  {pending === 'github' ? 'Opening...' : 'GitHub'}
                </button>
              </div>

              <p className="sol-auth-gate__signup">
                {isSignup ? 'Already have an account?' : 'Don\'t have an account?'}{' '}
                <button
                  disabled={busy}
                  onClick={() => {
                    setMode((current) => current === 'signin' ? 'signup' : 'signin')
                    setConfirmPassword('')
                    setError(null)
                  }}
                  type="button"
                >
                  {isSignup ? 'Sign in' : 'Create an account'}
                </button>
              </p>

              {error ? (
                <p className="sol-auth-gate__error" role="alert">
                  {error}
                </p>
              ) : null}
            </div>
          </form>
        </div>
      </section>

      <aside className="sol-auth-gate__image-pane" aria-hidden="true" />
    </main>
  )
}
