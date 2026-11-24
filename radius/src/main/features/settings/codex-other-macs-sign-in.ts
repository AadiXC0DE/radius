import { shell } from 'electron'

import { CodexOtherMacsSignIn } from '@main/lib/codex/other-macs-sign-in'

let signIn: CodexOtherMacsSignIn | null = null

/** The app's one sign-in for Codex on other Macs (Settings, AI, Other Macs). */
export function codexOtherMacsSignIn(): CodexOtherMacsSignIn {
  signIn ??= new CodexOtherMacsSignIn({ openExternal: (url) => shell.openExternal(url) })
  return signIn
}
