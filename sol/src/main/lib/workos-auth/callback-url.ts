import {
  WORKOS_AUTH_CALLBACK_HOST,
  WORKOS_AUTH_PROTOCOL,
} from './protocol'

export type ParsedWorkOSAuthCallback =
  | { ok: true; code: string; state: string | null }
  | { ok: false; error: string; isAuthCallback: boolean }

export function parseWorkOSAuthCallbackUrl(rawUrl: string): ParsedWorkOSAuthCallback {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return { ok: false, error: 'Invalid callback URL', isAuthCallback: false }
  }

  if (parsed.protocol !== `${WORKOS_AUTH_PROTOCOL}:`) {
    return { ok: false, error: 'Unsupported callback scheme', isAuthCallback: false }
  }

  if (parsed.hostname !== WORKOS_AUTH_CALLBACK_HOST || (parsed.pathname && parsed.pathname !== '/')) {
    return { ok: false, error: 'Unsupported WorkOS auth callback URL', isAuthCallback: true }
  }

  const providerError = parsed.searchParams.get('error')
  if (providerError) {
    return {
      ok: false,
      error: parsed.searchParams.get('error_description') || providerError,
      isAuthCallback: true,
    }
  }

  const code = parsed.searchParams.get('code')
  if (!code) {
    return { ok: false, error: 'No authorization code in callback', isAuthCallback: true }
  }

  return { ok: true, code, state: parsed.searchParams.get('state') }
}

export function isWorkOSAuthCallbackUrl(rawUrl: string): boolean {
  const result = parseWorkOSAuthCallbackUrl(rawUrl)
  if (result.ok) return true
  return result.isAuthCallback
}

export function validateWorkOSAuthCallbackState(
  returnedState: string | null,
  expectedState: string,
): { ok: true } | { ok: false; error: string } {
  if (!returnedState || returnedState !== expectedState) {
    return { ok: false, error: 'WorkOS callback state did not match the sign-in request' }
  }
  return { ok: true }
}
