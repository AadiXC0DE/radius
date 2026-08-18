import * as React from 'react'
import { Check, ChevronDown } from 'lucide-react'

import {
  PROJECT_GIT_OPEN_FILE_APP_OPTIONS,
  type ProjectGitOpenFileExternalApp,
} from '@shared/project-git/contracts'
import { PreferredEditorIcon } from './preferred-editor-icon'

export function OpenSharedSettingsButton({
  availableApps,
  filename,
  onOpen,
  preferredEditor,
}: {
  availableApps: readonly ProjectGitOpenFileExternalApp[]
  filename: string
  onOpen: (app: ProjectGitOpenFileExternalApp) => void | Promise<void>
  preferredEditor: ProjectGitOpenFileExternalApp
}) {
  const [open, setOpen] = React.useState(false)
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const availableAppSet = new Set(availableApps)
  const availableOptions = PROJECT_GIT_OPEN_FILE_APP_OPTIONS.filter(
    (option) => availableAppSet.has(option.id),
  )
  const openApp = availableAppSet.has(preferredEditor)
    ? preferredEditor
    : availableAppSet.has('system')
      ? 'system'
      : availableOptions[0]?.id ?? 'system'
  const preferredEditorLabel = PROJECT_GIT_OPEN_FILE_APP_OPTIONS.find(
    (option) => option.id === openApp,
  )?.label ?? 'editor'

  React.useEffect(() => {
    if (!open) return undefined
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return
      setOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [open])

  return (
    <div className="project-settings__open-root" ref={rootRef}>
      <div className="project-settings__open-control">
        <button
          className="project-settings__open-main"
          title={`Open ${filename} in ${preferredEditorLabel}`}
          type="button"
          onClick={() => void onOpen(openApp)}
        >
          <PreferredEditorIcon editor={openApp} />
          <span>Open {filename}</span>
        </button>
        <button
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label={`Choose an application to open ${filename}`}
          className="project-settings__open-disclosure"
          type="button"
          onClick={() => setOpen((current) => !current)}
        >
          <ChevronDown aria-hidden="true" size={14} />
        </button>
      </div>
      {open ? (
        <div className="project-settings__open-menu" role="menu" aria-label={`Open ${filename} with`}>
          {availableOptions.map((option) => (
            <button
              aria-checked={option.id === openApp}
              className="project-settings__open-menu-item"
              key={option.id}
              role="menuitemradio"
              type="button"
              onClick={() => {
                setOpen(false)
                void onOpen(option.id)
              }}
            >
              <PreferredEditorIcon editor={option.id} />
              <span>{option.label}</span>
              {option.id === openApp ? <Check aria-hidden="true" size={14} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
