import type {
  BrowserShellAuthLoginResult,
  BrowserShellAuthPasswordLoginRequest,
  BrowserShellAuthPasswordVerifyEmailRequest,
} from '@shared/auth/contracts'

import {
  exchangePasswordForTokens,
  signUpPasswordForTokens,
  verifyEmailForTokens,
  type ExchangedTokens,
} from './workos-config'
import { storeWorkOSTokens } from './workos-token-storage'

type PasswordAuthMode = 'login' | 'signup'

async function storeTokensAndReturnResult(tokens: ExchangedTokens): Promise<BrowserShellAuthLoginResult> {
  await storeWorkOSTokens({
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresIn: tokens.expiresIn,
    sessionId: tokens.sessionId,
    user: tokens.user,
  })
  return {
    ok: true,
    user: {
      id: tokens.user.id,
      email: tokens.user.email,
      name:
        [tokens.user.firstName, tokens.user.lastName].filter(Boolean).join(' ') ||
        undefined,
    },
  }
}

async function runWorkOSPasswordAuth(
  request: BrowserShellAuthPasswordLoginRequest | undefined,
  mode: PasswordAuthMode,
): Promise<BrowserShellAuthLoginResult> {
  const email = request?.email.trim().toLowerCase() ?? ''
  const password = request?.password ?? ''
  if (!email || !password) {
    return {
      ok: false,
      reason: 'exchange-failed',
      message: 'Enter your email and password to log in.',
    }
  }

  try {
    const result = await (mode === 'signup'
      ? signUpPasswordForTokens({ email, password })
      : exchangePasswordForTokens({ email, password }))

    if ('needsEmailVerification' in result && result.needsEmailVerification) {
      return {
        ok: false,
        reason: 'email-verification-required',
        pendingAuthenticationToken: result.pendingAuthenticationToken,
        email: result.email ?? email,
        message: 'Enter the verification code WorkOS sent to your email.',
      }
    }

    return storeTokensAndReturnResult(result)
  } catch (error) {
    return {
      ok: false,
      reason: 'exchange-failed',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

export function loginWithWorkOSPassword(
  request: BrowserShellAuthPasswordLoginRequest | undefined,
): Promise<BrowserShellAuthLoginResult> {
  return runWorkOSPasswordAuth(request, 'login')
}

export function signUpWithWorkOSPassword(
  request: BrowserShellAuthPasswordLoginRequest | undefined,
): Promise<BrowserShellAuthLoginResult> {
  return runWorkOSPasswordAuth(request, 'signup')
}

export async function verifyWorkOSEmailCode(
  request: BrowserShellAuthPasswordVerifyEmailRequest | undefined,
): Promise<BrowserShellAuthLoginResult> {
  const pendingAuthenticationToken = request?.pendingAuthenticationToken.trim() ?? ''
  const code = request?.code.trim() ?? ''
  if (!pendingAuthenticationToken || !code) {
    return {
      ok: false,
      reason: 'exchange-failed',
      message: 'Enter the verification code from your email.',
    }
  }

  try {
    const tokens = await verifyEmailForTokens({ pendingAuthenticationToken, code })
    return storeTokensAndReturnResult(tokens)
  } catch (error) {
    return {
      ok: false,
      reason: 'exchange-failed',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
