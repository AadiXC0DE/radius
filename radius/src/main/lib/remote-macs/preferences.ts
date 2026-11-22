/**
 * The two switches for Claude Code on other Macs. Each is a setting, with an
 * environment variable that wins when set: `1` on, `0` off.
 */
export interface RemoteClaudePreferences {
  /** Claude Code may move a session to another Mac and back. */
  otherMacs: boolean
  /** Without a stored sign-in for other Macs, hand over this Mac's Claude login. */
  lendSignIn: boolean
}

type StoredPreferences = { claudeCodeOtherMacs: boolean; claudeCodeLendSignIn: boolean }

function override(value: string | undefined): boolean | null {
  return value === '1' ? true : value === '0' ? false : null
}

async function storedPreferences(): Promise<StoredPreferences | null> {
  // Tests and scripts run this module outside the app, where the settings
  // would be those of whoever runs them.
  if (!process.versions.electron) return null
  try {
    const { getNativeSettingsPreferences } = await import('@main/features/settings/settings-preferences-store')
    return getNativeSettingsPreferences()
  } catch {
    return null
  }
}

export async function remoteClaudePreferences(
  env: NodeJS.ProcessEnv = process.env,
  readStored: () => Promise<StoredPreferences | null> = storedPreferences,
): Promise<RemoteClaudePreferences> {
  const otherMacs = override(env.RADIUS_CLAUDE_REMOTE_WORKSPACES)
  const lendSignIn = override(env.RADIUS_CLAUDE_REMOTE_LEND_LOGIN)
  if (otherMacs !== null && lendSignIn !== null) return { otherMacs, lendSignIn }
  const stored = await readStored()
  return {
    otherMacs: otherMacs ?? stored?.claudeCodeOtherMacs === true,
    lendSignIn: lendSignIn ?? stored?.claudeCodeLendSignIn === true,
  }
}
