import * as React from 'react'

import type { ProjectGitOpenFileExternalApp } from '@shared/project-git/contracts'

const PREFERRED_EDITOR_KEY = 'inspector.settings.preferredEditor'
const DEFAULT_PREFERRED_EDITOR: ProjectGitOpenFileExternalApp = 'cursor'

export function useProjectGitPreferredEditor(): ProjectGitOpenFileExternalApp {
  return useProjectGitPreferredEditorPreference().preferredEditor
}

export function useProjectGitPreferredEditorPreference(): {
  preferredEditor: ProjectGitOpenFileExternalApp
  setPreferredEditor: (editor: ProjectGitOpenFileExternalApp) => Promise<void>
} {
  const [preferredEditor, setPreferredEditor] =
    React.useState<ProjectGitOpenFileExternalApp>(getLegacyPreferredEditor)
  const changeVersionRef = React.useRef(0)
  const pendingChangeRef = React.useRef<number | null>(null)

  const applyPreferredEditor = React.useCallback((editor: ProjectGitOpenFileExternalApp) => {
    setPreferredEditor(editor)
    try {
      window.localStorage.setItem(PREFERRED_EDITOR_KEY, editor)
    } catch {
      // Native settings remain authoritative when local storage is unavailable.
    }
  }, [])

  React.useEffect(() => {
    let cancelled = false
    const changeVersion = changeVersionRef.current

    void window.browserShell.getSettingsPreferences()
      .then((preferences) => {
        if (cancelled || changeVersion !== changeVersionRef.current) return
        applyPreferredEditor(getPreferredEditorFromPreferences(preferences))
      })
      .catch(() => { /* Keep the cached choice if the initial read fails. */ })

    const unsubscribe = window.browserShell.onSettingsPreferencesUpdated((preferences) => {
      // An earlier write's broadcast must not replace a newer local selection.
      if (pendingChangeRef.current !== null) return
      changeVersionRef.current += 1
      applyPreferredEditor(getPreferredEditorFromPreferences(preferences))
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [applyPreferredEditor])

  const updatePreferredEditor = React.useCallback(async (editor: ProjectGitOpenFileExternalApp) => {
    const previousEditor = getLegacyPreferredEditor()
    const changeVersion = ++changeVersionRef.current
    pendingChangeRef.current = changeVersion
    applyPreferredEditor(editor)
    try {
      const preferences = await window.browserShell.updateSettingsPreferences({ preferredEditor: editor })
      if (changeVersion !== changeVersionRef.current) return
      applyPreferredEditor(getPreferredEditorFromPreferences(preferences))
    } catch (error) {
      if (changeVersion === changeVersionRef.current) {
        const preferences = await window.browserShell.getSettingsPreferences().catch(() => null)
        if (changeVersion === changeVersionRef.current) {
          applyPreferredEditor(preferences ? getPreferredEditorFromPreferences(preferences) : previousEditor)
        }
      }
      throw error
    } finally {
      if (pendingChangeRef.current === changeVersion) pendingChangeRef.current = null
    }
  }, [applyPreferredEditor])

  return React.useMemo(() => ({
    preferredEditor,
    setPreferredEditor: updatePreferredEditor,
  }), [preferredEditor, updatePreferredEditor])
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
