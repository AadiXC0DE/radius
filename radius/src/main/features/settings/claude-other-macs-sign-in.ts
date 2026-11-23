import { shell } from 'electron'

import { RemoteClaudeSignIn } from '@main/lib/claude-code/remote-sign-in'
import { requestClaudeCodeLongLivedToken } from '@main/lib/pi/pi-auth'

let signIn: RemoteClaudeSignIn | null = null

/** The app's one sign-in for Claude Code on other Macs (Settings, AI, Other Macs). */
export function claudeOtherMacsSignIn(): RemoteClaudeSignIn {
  signIn ??= new RemoteClaudeSignIn({
    requestToken: (signal) => requestClaudeCodeLongLivedToken({
      signal,
      openExternal: (url) => shell.openExternal(url),
    }),
  })
  return signIn
}
