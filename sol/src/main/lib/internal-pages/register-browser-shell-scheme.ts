import { protocol } from 'electron'

export const BROWSER_SHELL_SCHEME = 'browser-shell'

export const BROWSER_SHELL_SCHEME_PRIVILEGES: Electron.Privileges = {
  standard: true,
  secure: true,
  supportFetchAPI: true,
  corsEnabled: true,
}

const GLOBAL_KEY = '__browserShellPrivilegedSchemes'

function getRegisteredSchemes(): Set<string> {
  const globalObject = globalThis as Record<string, unknown>
  if (!(globalObject[GLOBAL_KEY] instanceof Set)) {
    globalObject[GLOBAL_KEY] = new Set<string>()
  }
  return globalObject[GLOBAL_KEY] as Set<string>
}

// Must run before any other browser-shell imports can construct or parse URLs.
// Chromium DCHECKs if privileged schemes are added after the URL registries are
// used, so keep this module dependency-free apart from Electron's protocol API.
export function registerBrowserShellSchemeAsPrivileged(): void {
  const registeredSchemes = getRegisteredSchemes()
  if (registeredSchemes.has(BROWSER_SHELL_SCHEME)) return
  protocol.registerSchemesAsPrivileged([
    {
      scheme: BROWSER_SHELL_SCHEME,
      privileges: BROWSER_SHELL_SCHEME_PRIVILEGES,
    },
  ])
  registeredSchemes.add(BROWSER_SHELL_SCHEME)
}

registerBrowserShellSchemeAsPrivileged()
