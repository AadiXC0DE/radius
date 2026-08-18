import { loadNativeModule } from '@main/lib/native/load-native-module'

type NativeAuthSessionSuccess = {
  success: true
  callbackUrl: string
}

type NativeAuthSessionFailure = {
  success: false
  canceled?: boolean
  error?: string
}

type NativeAuthSessionResult = NativeAuthSessionSuccess | NativeAuthSessionFailure

type NativeAuthSessionModule = {
  startAuthSession: (
    authorizationUrl: string,
    callbackScheme: string,
  ) => Promise<NativeAuthSessionResult>
}

export type MacAuthSessionResult =
  | { type: 'unavailable' }
  | { type: 'success'; callbackUrl: string }
  | { type: 'canceled' }
  | { type: 'error'; error: string }

const AUTH_DEBUG_ENABLED = process.env.RADIUS_WORKOS_AUTH_DEBUG === '1'
const AUTH_LOG_PREFIX = '[browser-shell:workos-auth]'

function authDebug(event: string, detail: Record<string, unknown> = {}): void {
  if (!AUTH_DEBUG_ENABLED) return
  console.info(AUTH_LOG_PREFIX, event, detail)
}

function load(): NativeAuthSessionModule | null {
  return loadNativeModule<NativeAuthSessionModule>(
    'macos-auth-session',
    'macos_auth_session_bridge.node',
  )
}

export async function startMacAuthSession(
  authorizationUrl: string,
  callbackScheme: string,
): Promise<MacAuthSessionResult> {
  authDebug('native-auth-session:start', {
    platform: process.platform,
    callbackScheme,
    authorizationOrigin: new URL(authorizationUrl).origin,
    authorizationPath: new URL(authorizationUrl).pathname,
  })
  const mod = load()
  if (!mod) {
    authDebug('native-auth-session:unavailable')
    return { type: 'unavailable' }
  }

  let result: NativeAuthSessionResult
  try {
    result = await mod.startAuthSession(authorizationUrl, callbackScheme)
  } catch (error) {
    authDebug('native-auth-session:threw', {
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
  authDebug('native-auth-session:result', {
    success: result.success,
    canceled: result.success ? undefined : result.canceled,
    error: result.success ? undefined : result.error,
    hasCallbackUrl: result.success ? Boolean(result.callbackUrl) : undefined,
  })
  if (result.success) {
    return { type: 'success', callbackUrl: result.callbackUrl }
  }
  if (result.canceled) {
    return { type: 'canceled' }
  }
  return { type: 'error', error: result.error || 'Authentication session failed.' }
}
