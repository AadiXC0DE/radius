type DevelopmentKeychainApp = {
  isPackaged: boolean
  commandLine: {
    hasSwitch(name: string): boolean
    appendSwitch(name: string): void
  }
}

/** Apply the dev launcher's Keychain policy even when Electron is started directly. */
export function configureDevelopmentKeychain(
  app: DevelopmentKeychainApp,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): void {
  if (platform !== 'darwin' || app.isPackaged) return
  // Preserve the launcher's explicit opt-out for deliberate real-Keychain tests.
  if (/^(0|false|no|off)$/i.test(env.RADIUS_DEV_USE_MOCK_KEYCHAIN?.trim() ?? '')) return
  if (!app.commandLine.hasSwitch('use-mock-keychain')) {
    app.commandLine.appendSwitch('use-mock-keychain')
  }
}
