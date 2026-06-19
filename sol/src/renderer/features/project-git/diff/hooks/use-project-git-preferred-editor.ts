import * as React from 'react'

import type { ProjectGitOpenFileExternalApp } from '@shared/project-git/contracts'

const PREFERRED_EDITOR_KEY = 'inspector.settings.preferredEditor'
const DEFAULT_PREFERRED_EDITOR: ProjectGitOpenFileExternalApp = 'cursor'

export function useProjectGitPreferredEditor(): ProjectGitOpenFileExternalApp {
  const [preferredEditor, setPreferredEditor] =
    React.useState<ProjectGitOpenFileExternalApp>(DEFAULT_PREFERRED_EDITOR)

  React.useEffect(() => {
    let cancelled = false

    void window.browserShell.getSettingsPreferences()
      .then((preferences) => {
        if (cancelled) return
        setPreferredEditor(getPreferredEditorFromPreferences(preferences))
      })
      .catch(() => {
        if (cancelled) return
        setPreferredEditor(getLegacyPreferredEditor())
      })

    const unsubscribe = window.browserShell.onSettingsPreferencesUpdated((preferences) => {
      setPreferredEditor(getPreferredEditorFromPreferences(preferences))
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return preferredEditor
}

function getPreferredEditorFromPreferences(
  preferences: Record<string, unknown> | null | undefined,
): ProjectGitOpenFileExternalApp {
  const value = preferences?.preferredEditor
  return typeof value === 'string' && isProjectGitOpenFileExternalApp(value)
    ? value
    : getLegacyPreferredEditor()
}

function getLegacyPreferredEditor(): ProjectGitOpenFileExternalApp {
  if (typeof window === 'undefined') return DEFAULT_PREFERRED_EDITOR
  try {
    const stored = window.localStorage.getItem(PREFERRED_EDITOR_KEY)
    return isProjectGitOpenFileExternalApp(stored) ? stored : DEFAULT_PREFERRED_EDITOR
  } catch {
    return DEFAULT_PREFERRED_EDITOR
  }
}

function isProjectGitOpenFileExternalApp(value: string | null): value is ProjectGitOpenFileExternalApp {
  return value === 'finder'
    || value === 'cursor'
    || value === 'vscode'
    || value === 'vscode-insiders'
    || value === 'zed'
    || value === 'windsurf'
    || value === 'sublime'
    || value === 'xcode'
    || value === 'warp'
    || value === 'terminal'
    || value === 'iterm'
    || value === 'ghostty'
    || value === 'intellij'
    || value === 'webstorm'
    || value === 'pycharm'
    || value === 'phpstorm'
    || value === 'rubymine'
    || value === 'goland'
    || value === 'clion'
    || value === 'rider'
    || value === 'datagrip'
    || value === 'appcode'
    || value === 'fleet'
    || value === 'rustrover'
    || value === 'system'
}
