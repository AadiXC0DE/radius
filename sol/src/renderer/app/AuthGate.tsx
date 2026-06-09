import * as React from 'react'

import type {
  BrowserShellAuthStatus,
} from '@shared/auth/contracts'
import githubOAuthIcon from './assets/github.svg'
import googleOAuthIcon from './assets/google.svg'

const CHECKING_AUTH_STATUS: BrowserShellAuthStatus = {
  authenticated: false,
  reason: 'checking',
}

function authStatusMessage(status: BrowserShellAuthStatus): string | null {
  if (status.authenticated) return null
  if (status.message) return status.message
  switch (status.reason) {
    case 'token-store-unreadable':
      return 'Sol could not read your saved session. Log in again to continue.'
    case 'refresh-token-missing':
    case 'refresh-expired':
      return 'Your Sol session expired. Log in again to continue.'
    case 'refresh-failed':
      return 'Sol could not refresh your session. Check your connection and try again.'
    default:
      return null
  }
}

function authFailureMessage(
  result: Awaited<ReturnType<typeof window.browserShell.startLogin>>,
  fallbackMessage: string,
): string {
  if (result.ok || result.reason === 'email-verification-required') return fallbackMessage

  const message = result.message || fallbackMessage
  const lower = message.toLowerCase()
  if (
    lower.includes('already') ||
    lower.includes('invalid') ||
    lower.includes('password') ||
    lower.includes('credential') ||
    lower.includes('authentication')
  ) {
    return 'Could not continue with that email and password.'
  }
  return message
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = React.useState<BrowserShellAuthStatus>(CHECKING_AUTH_STATUS)
  const [pendingHint, setPendingHint] = React.useState<'login' | 'signup' | 'verify' | 'google' | null>(null)
  const [loginError, setLoginError] = React.useState<string | null>(null)
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [verificationCode, setVerificationCode] = React.useState('')
  const [verification, setVerification] = React.useState<{
    pendingAuthenticationToken: string
    email?: string
  } | null>(null)

  React.useEffect(() => {
    let mounted = true

    void window.browserShell.getAuthStatus()
      .then((nextStatus) => {
        if (!mounted) return
        setStatus(nextStatus)
      })
      .catch((error) => {
        if (!mounted) return
        setStatus({
          authenticated: false,
          reason: 'token-store-unreadable',
          message: error instanceof Error ? error.message : String(error),
        })
      })

    const unsubscribe = window.browserShell.onAuthChanged((nextStatus) => {
      setStatus(nextStatus)
      if (nextStatus.authenticated) {
        setLoginError(null)
        setPendingHint(null)
        setVerification(null)
        setVerificationCode('')
      }
    })

    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  const acceptLoginResult = React.useCallback(async (
    result: Awaited<ReturnType<typeof window.browserShell.startLogin>>,
    fallbackMessage: string,
  ) => {
    if (result.ok) {
      setStatus({
        authenticated: true,
        user: result.user,
      })
      return
    }

    if (result.reason === 'email-verification-required') {
      setVerification({
        pendingAuthenticationToken: result.pendingAuthenticationToken,
        email: result.email,
      })
      setVerificationCode('')
      setLoginError(null)
      return
    }

    const nextStatus = await window.browserShell.getAuthStatus()
    setStatus(nextStatus)
    if (!nextStatus.authenticated) {
      setLoginError(authFailureMessage(result, fallbackMessage))
    }
  }, [])

  const completeEmailVerification = React.useCallback(async () => {
    const code = verificationCode.trim()
    if (!verification || !code) {
      setLoginError('Enter the verification code from your email.')
      return
    }

    setPendingHint('verify')
    setLoginError(null)

    try {
      const result = await window.browserShell.verifyEmailWithCode({
        pendingAuthenticationToken: verification.pendingAuthenticationToken,
        code,
      })
      await acceptLoginResult(result, 'Sol could not verify that code.')
    } catch {
      setLoginError('Could not verify that code. Check the code and try again.')
    } finally {
      setPendingHint(null)
    }
  }, [acceptLoginResult, verification, verificationCode])

  const startPasswordAuth = React.useCallback(async (mode: 'login' | 'signup') => {
    const trimmedEmail = email.trim()
    if (!trimmedEmail || !password) {
      setLoginError(
        mode === 'signup'
          ? 'Enter your email and password to sign up.'
          : 'Enter your email and password to log in.',
      )
      return
    }

    setPendingHint(mode)
    setLoginError(null)
    setVerification(null)
    setVerificationCode('')

    try {
      const request = {
        email: trimmedEmail,
        password,
      }
      const result = mode === 'signup'
        ? await window.browserShell.signUpWithPassword(request)
        : await window.browserShell.loginWithPassword(request)
      await acceptLoginResult(result, 'Sol could not continue with those credentials.')
    } catch {
      setLoginError('Could not continue with that email and password.')
    } finally {
      setPendingHint(null)
    }
  }, [acceptLoginResult, email, password])

  const startGoogleOAuth = React.useCallback(async () => {
    setPendingHint('google')
    setLoginError(null)
    setVerification(null)
    setVerificationCode('')

    try {
      const result = await window.browserShell.startLogin({
        provider: 'GoogleOAuth',
        loginHint: email.trim() || undefined,
      })
      await acceptLoginResult(result, 'Sol could not continue with Google.')
    } catch {
      setLoginError('Could not continue with Google.')
    } finally {
      setPendingHint(null)
    }
  }, [acceptLoginResult, email])

  if (status.authenticated) return <>{children}</>

  const statusMessage = authStatusMessage(status)
  const isChecking = status.reason === 'checking'
  const isPending = pendingHint !== null
  const isVerifyingEmail = verification !== null
  const primaryLabel = isPending
    ? (
        pendingHint === 'verify'
          ? 'Verifying...'
          : pendingHint === 'google'
            ? 'Opening Google...'
          : pendingHint === 'signup'
            ? 'Signing up...'
            : 'Logging in...'
      )
    : (isVerifyingEmail ? 'Verify email' : 'Log in')

  return (
    <main className="sol-auth-gate" data-brand="sol" aria-busy={isChecking || isPending}>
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
              void completeEmailVerification()
            } else {
              void startPasswordAuth('login')
            }
          }}
        >
          {isVerifyingEmail ? (
            <div className="sol-auth-gate__fields">
              <p className="sol-auth-gate__hint">
                Enter the verification code WorkOS sent to your email.
              </p>
              <label className="sol-auth-gate__field">
                <span>Code</span>
                <input
                  autoComplete="one-time-code"
                  disabled={isChecking || isPending}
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
                  disabled={isChecking || isPending}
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
                  autoComplete="current-password"
                  disabled={isChecking || isPending}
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
              disabled={isChecking || isPending}
            >
              {isChecking ? 'Checking session...' : primaryLabel}
            </button>
            <button
              type="button"
              className="sol-auth-gate__secondary"
              disabled={isChecking || isPending}
              onClick={() => {
                if (isVerifyingEmail) {
                  setVerification(null)
                  setVerificationCode('')
                  setLoginError(null)
                } else {
                  void startPasswordAuth('signup')
                }
              }}
            >
              {isVerifyingEmail ? 'Use another email' : 'Sign up'}
            </button>
          </div>

          {!isVerifyingEmail ? (
            <div className="sol-auth-gate__oauth-row" aria-label="OAuth sign in options">
              <button
                type="button"
                className="sol-auth-gate__oauth-button"
                disabled={isChecking || isPending}
                onClick={() => {
                  void startGoogleOAuth()
                }}
              >
                <img
                  className="sol-auth-gate__oauth-icon"
                  src={googleOAuthIcon}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                />
                <span>Google</span>
              </button>
              <button
                type="button"
                className="sol-auth-gate__oauth-button"
                disabled
                title="GitHub sign in is coming soon."
              >
                <img
                  className="sol-auth-gate__oauth-icon"
                  src={githubOAuthIcon}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                />
                <span>GitHub</span>
              </button>
            </div>
          ) : null}
        </form>

        {loginError || statusMessage ? (
          <p className="sol-auth-gate__error" role="alert">
            {loginError || statusMessage}
          </p>
        ) : null}
      </section>
    </main>
  )
}
