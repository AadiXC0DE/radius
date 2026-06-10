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
  const mod = load()
  if (!mod) return { type: 'unavailable' }

  const result = await mod.startAuthSession(authorizationUrl, callbackScheme)
  if (result.success) {
    return { type: 'success', callbackUrl: result.callbackUrl }
  }
  if (result.canceled) {
    return { type: 'canceled' }
  }
  return { type: 'error', error: result.error || 'Authentication session failed.' }
}
