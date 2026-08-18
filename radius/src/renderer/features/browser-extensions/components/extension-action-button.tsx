import * as React from 'react'
import { Puzzle } from 'lucide-react'

import Tooltip from '@renderer/components/native-tooltip'
import type { BrowserShellExtensionActionMetadata } from '@shared/browser-extensions/action-contracts'

import { extensionTooltipLabel, rgba } from '../lib/action-display'

const actionButtonClass = (active: boolean, disabled: boolean) =>
  `relative flex size-7 items-center justify-center rounded-md transition-colors ${
    disabled
      ? 'cursor-default text-[var(--browser-chrome-icon-disabled)] opacity-60'
      : active
        ? 'bg-[var(--browser-chrome-hover-bg)] text-[var(--browser-chrome-icon-hover)]'
        : 'text-[var(--browser-chrome-icon)] hover:bg-[var(--browser-chrome-hover-bg)] hover:text-[var(--browser-chrome-icon-hover)]'
  }`

export function ExtensionActionIcon({ action }: { action: BrowserShellExtensionActionMetadata }) {
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    setFailed(false)
  }, [action.iconUrl])

  if (action.iconUrl && !failed) {
    return (
      <img
        src={action.iconUrl}
        alt=""
        className="size-[17px] object-contain"
        draggable={false}
        onError={() => setFailed(true)}
      />
    )
  }

  return <Puzzle className="size-[17px]" />
}

function ExtensionActionBadge({ action }: { action: BrowserShellExtensionActionMetadata }) {
  if (!action.badgeText) return null
  return (
    <span
      className="pointer-events-none absolute -bottom-0.5 -right-0.5 max-w-[24px] truncate rounded-[3px] px-[3px] text-[9px] font-semibold leading-[12px] shadow-sm"
      style={{
        backgroundColor: rgba(action.badgeBackgroundColor),
        color: rgba(action.badgeTextColor),
      }}
    >
      {action.badgeText}
    </span>
  )
}

export function ExtensionActionButton({
  action,
  disabled,
  onContextMenu,
  onExecute,
  popupOpen,
}: {
  action: BrowserShellExtensionActionMetadata
  disabled: boolean
  onContextMenu: (
    action: BrowserShellExtensionActionMetadata,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => void
  onExecute: (action: BrowserShellExtensionActionMetadata, buttonElement: HTMLButtonElement) => void
  popupOpen: boolean
}) {
  const label = extensionTooltipLabel(action)

  return (
    <Tooltip title={label}>
      <button
        type="button"
        className={actionButtonClass(popupOpen, disabled)}
        aria-label={label}
        aria-pressed={popupOpen}
        disabled={disabled}
        data-testid="browser-extension-action-button"
        onClick={(event) => {
          onExecute(action, event.currentTarget)
        }}
        onContextMenu={(event) => {
          onContextMenu(action, event)
        }}
      >
        <ExtensionActionIcon action={action} />
        <ExtensionActionBadge action={action} />
      </button>
    </Tooltip>
  )
}
