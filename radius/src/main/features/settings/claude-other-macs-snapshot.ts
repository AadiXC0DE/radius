import type { NativeSettingsInfoRowSnapshot } from '@shared/settings/types'
import type { RemoteSignInStatus } from '@main/lib/claude-code/remote-sign-in'
import type { CodexOtherMacsSignInStatus } from '@main/lib/codex/other-macs-sign-in'

export const CLAUDE_OTHER_MACS_ROW_IDS = [
  'claude-other-macs-header',
  'claude-other-macs',
  'claude-other-macs-sign-in',
  'claude-other-macs-lend-sign-in',
  'codex-other-macs-sign-in',
] as const

function codexSignInRow(status: CodexOtherMacsSignInStatus): NativeSettingsInfoRowSnapshot {
  const row = { id: 'codex-other-macs-sign-in', label: 'Codex sign-in for other Macs' }
  const action = (operation: 'sign-in' | 'cancel' | 'sign-out') => ({ type: 'codex-other-macs-sign-in' as const, operation })
  switch (status.state) {
    case 'signing-in':
      return { ...row, description: 'Finish signing in in your browser.', statusAccessory: 'loading',
        buttonLabel: 'Cancel', actionPayload: action('cancel') }
    case 'signed-in':
      return { ...row, description: 'Signed in with your ChatGPT account. The sign-in stays on this Mac.',
        buttonLabel: 'Sign Out', actionPayload: action('sign-out') }
    case 'signed-out':
      return { ...row, description: 'Signs Codex in on your other Macs with your ChatGPT account. The sign-in stays on this Mac and is lent to them while they work.',
        buttonLabel: 'Sign In…', actionPayload: action('sign-in') }
  }
}

function signInRow(status: RemoteSignInStatus, formatDate: (time: number) => string): NativeSettingsInfoRowSnapshot {
  const row = { id: 'claude-other-macs-sign-in', label: 'Claude sign-in for other Macs' }
  const action = (operation: 'sign-in' | 'cancel' | 'sign-out') => ({ type: 'claude-other-macs-sign-in' as const, operation })
  switch (status.state) {
    case 'signing-in':
      return { ...row, description: 'Finish signing in in your browser.', statusAccessory: 'loading',
        buttonLabel: 'Cancel', actionPayload: action('cancel') }
    case 'saving':
      // A moment between the browser and the keychain; a Cancel pressed just before it still cancels.
      return { ...row, description: 'Saving the sign-in.', statusAccessory: 'loading' }
    case 'signed-in':
      return { ...row, description: status.expiresAt === undefined ? 'Signed in.' : `Signed in until ${formatDate(status.expiresAt)}.`,
        buttonLabel: 'Sign Out', actionPayload: action('sign-out') }
    case 'expired':
      return { ...row, description: `The sign-in ended on ${formatDate(status.expiresAt)}.`,
        buttonLabel: 'Sign In…', actionPayload: action('sign-in') }
    case 'signed-out':
      return { ...row, description: 'Signs Claude Code in on your other Macs for a year. It is kept in this Mac’s keychain.',
        buttonLabel: 'Sign In…', actionPayload: action('sign-in') }
  }
}

/**
 * Agents on other Macs: the switch, and below it how Claude Code and Codex
 * are signed in there. The sign-in rows appear only while the switch is on.
 */
export function buildClaudeOtherMacsRows(options: {
  preferences: { claudeCodeOtherMacs: boolean; claudeCodeLendSignIn: boolean }
  signIn: RemoteSignInStatus
  codexSignIn: CodexOtherMacsSignInStatus
  /** Names of the Macs added with `radius machine add`. */
  macNames: readonly string[]
  formatDate?: (time: number) => string
}): NativeSettingsInfoRowSnapshot[] {
  const { preferences, macNames } = options
  const formatDate = options.formatDate
    ?? ((time: number) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(time))
  const where = macNames.length === 0
    ? 'Add a Mac first: choose Add a project in the sidebar and then Add a Mac… in its menu, or run radius machine add <ssh host> in Terminal.'
    : `Your other Macs: ${macNames.join(', ')}.`
  const rows: NativeSettingsInfoRowSnapshot[] = [
    { id: 'claude-other-macs-header', label: 'Other Macs', kind: 'section-header' },
    { id: 'claude-other-macs', label: 'Let Claude Code and Codex work on my other Macs', kind: 'checkbox',
      description: `A chat can move to another Mac and back when you ask. ${where}`,
      checkboxValue: preferences.claudeCodeOtherMacs,
      actionPayload: { type: 'update-preference', key: 'claudeCodeOtherMacs', value: !preferences.claudeCodeOtherMacs } },
  ]
  if (!preferences.claudeCodeOtherMacs) return rows
  rows.push(
    signInRow(options.signIn, formatDate),
    { id: 'claude-other-macs-lend-sign-in', label: 'Otherwise use this Mac’s Claude sign-in', kind: 'checkbox',
      description: 'Used when there is no sign-in for other Macs. It stops working after a few hours, which can cut a long task short.',
      checkboxValue: preferences.claudeCodeLendSignIn,
      actionPayload: { type: 'update-preference', key: 'claudeCodeLendSignIn', value: !preferences.claudeCodeLendSignIn } },
    codexSignInRow(options.codexSignIn),
  )
  return rows
}
