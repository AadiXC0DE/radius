import { loadNativeModule } from '@main/lib/native/load-native-module'

// Thin TS wrapper over the macos-web-auth native addon, which drives
// ASWebAuthenticationSession. The native side delivers its result through a
// one-shot callback with a JSON payload; we adapt that to a Promise.

interface NativeWebAuthModule {
  startWebAuth(
    url: string,
    callbackScheme: string,
    prefersEphemeral: boolean,
    callback: (json: string) => void,
  ): boolean
  cancelWebAuth(): boolean
}

interface WebAuthResultPayload {
  ok: boolean
  callbackUrl?: string
  canceled?: boolean
  error?: string
}

export type WebAuthSessionResult =
  | { ok: true; callbackUrl: string }
  | { ok: false; canceled: boolean; error?: string }

function loadModule(): NativeWebAuthModule | null {
  return loadNativeModule<NativeWebAuthModule>('macos-web-auth', 'web_auth_bridge.node')
}

/** True when the platform can run a system web-auth session (macOS + addon built). */
export function isWebAuthSessionAvailable(): boolean {
  return loadModule() !== null
}

/**
 * Open `url` in a system ASWebAuthenticationSession and resolve with the
 * captured redirect to `callbackScheme://…`. Rejects only if the session
 * could not be started; user cancellation and provider errors resolve with
 * `{ ok: false }` so callers can branch without try/catch.
 */
export function startWebAuthSession(
  url: string,
  callbackScheme: string,
  options: { prefersEphemeral?: boolean } = {},
): Promise<WebAuthSessionResult> {
  const native = loadModule()
  if (!native) {
    return Promise.reject(new Error('Web auth session is not available on this platform'))
  }

  return new Promise<WebAuthSessionResult>((resolve, reject) => {
    let settled = false
    const started = native.startWebAuth(
      url,
      callbackScheme,
      options.prefersEphemeral ?? false,
      (json: string) => {
        if (settled) return
        settled = true
        let payload: WebAuthResultPayload
        try {
          payload = JSON.parse(json) as WebAuthResultPayload
        } catch (error) {
          reject(
            new Error(
              `Malformed web auth payload: ${error instanceof Error ? error.message : String(error)}`,
            ),
          )
          return
        }
        if (payload.ok && payload.callbackUrl) {
          resolve({ ok: true, callbackUrl: payload.callbackUrl })
        } else {
          resolve({ ok: false, canceled: payload.canceled === true, error: payload.error })
        }
      },
    )
    if (!started && !settled) {
      settled = true
      reject(new Error('Failed to start web auth session'))
    }
  })
}

/** Cancel any in-flight web auth session. No-op if none is active. */
export function cancelWebAuthSession(): void {
  loadModule()?.cancelWebAuth()
}
