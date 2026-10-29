import React from 'react'
import type { CSSProperties } from 'react'
import { UserRound } from 'lucide-react'

import { useProfiles } from '@renderer/features/profiles/hooks/use-profiles'
import { truncateProfileSwitcherLabel } from '@renderer/features/profiles/lib/profile-switcher-label'
import { selectProfileFromSwitcher } from '@renderer/features/profiles/lib/select-profile-from-switcher'
import { HatGlasses } from '@renderer/shared/icons/hat-glasses'

type ProfileSwitcherButtonProps = {
  children?: React.ReactNode
  dropTargetActive?: boolean
  labelMaxLength?: number
  nameMaxWidthPx?: number
  pillRef?: (element: HTMLDivElement | null) => void
  tabDragging?: boolean
  /**
   * Visual variant.
   *  - `pill` (default): name + chevron in a bordered pill. Used by the
   *    top-of-window tab bar where horizontal real-estate is plentiful.
   *  - `icon`: square 28×28 button with just a person glyph. Used by the
   *    sidebar layout where the strip is too narrow for a name pill and
   *    the design calls for a row of compact icon buttons next to the
   *    macOS traffic lights.
   */
  variant?: 'pill' | 'icon'
}

type ProfileSwitcherPillStyle = CSSProperties & {
  '--profile-switcher-pill-button-max-width'?: string
}

// Compact pill button mounted in the tab bar that opens the profile switcher
// menu. Clicking pops a real macOS NSMenu (rendered by the native bridge)
// rather than an HTML dropdown, so styling, hit-testing, and keyboard
// behaviour all match the platform.
// Keyboard shortcut: ⌃1..⌃9 switches/focuses the profile at that position.
export default function ProfileSwitcherButton({
  children,
  dropTargetActive = false,
  labelMaxLength,
  nameMaxWidthPx,
  pillRef,
  tabDragging = false,
  variant = 'pill',
}: ProfileSwitcherButtonProps = {}) {
  const { currentProfile, switchProfile, openProfileWindow } = useProfiles()
  const buttonRef = React.useRef<HTMLButtonElement | null>(null)
  const [busy, setBusy] = React.useState(false)
  const profileName = currentProfile?.name ?? 'Profile'
  const privateBrowsing = currentProfile?.offTheRecord === true
  const profileLabel = labelMaxLength === undefined
    ? profileName
    : truncateProfileSwitcherLabel(profileName, labelMaxLength)
  const ariaProfileMode = privateBrowsing ? 'private profile' : 'profile'

  const handleManageProfiles = React.useCallback(() => {
    void window.browserShell.openSettings({
      section: 'profiles',
      profileId: currentProfile?.id,
    })
  }, [currentProfile?.id])

  const handleClick = React.useCallback(async () => {
    const button = buttonRef.current
    if (!button) return
    const rect = button.getBoundingClientRect()
    // Anchor below the leading edge of the pill, in screen coordinates.
    const screenX = Math.round(window.screenX + rect.left)
    const screenY = Math.round(window.screenY + rect.bottom + 4)

    setBusy(true)
    try {
      const result = await window.browserShell.profiles.showProfileSwitcherMenu({
        presentationTarget: 'screen-point',
        screenX,
        screenY,
      })
      if (!result) return
      if (result.action === 'select-profile') {
        await selectProfileFromSwitcher(currentProfile, result.profileId, { switchProfile, openProfileWindow })
      } else if (result.action === 'open-private-window') {
        await window.browserShell.openPrivateWindow()
      } else if (result.action === 'edit-profiles') {
        handleManageProfiles()
      }
    } finally {
      setBusy(false)
    }
  }, [currentProfile, handleManageProfiles, openProfileWindow, switchProfile])

  // ⌃1..⌃9 jump to the n-th profile. The actual handlers live in
  // App.tsx's `<BrowserShortcutsProvider>` so they fire from any
  // browser-shell window — including when a <contentview> has focus,
  // which a window-keydown listener cannot see.

  if (variant === 'icon') {
    return (
      <div
        className="relative flex items-center"
        style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
      >
        <button
          ref={buttonRef}
          type="button"
          className="profile-switcher-icon"
          onClick={() => {
            if (busy) return
            void handleClick()
          }}
          aria-haspopup="menu"
          aria-label={`Switch ${ariaProfileMode} (current: ${profileName})`}
        >
          {privateBrowsing ? (
            <HatGlasses size={16} strokeWidth={1.75} />
          ) : (
            <UserRound size={16} strokeWidth={1.75} />
          )}
        </button>
      </div>
    )
  }

  return (
    <div
      ref={pillRef}
      className="profile-switcher-pill"
      data-drop-target-active={dropTargetActive ? 'true' : 'false'}
      data-has-pinned-tabs={children ? 'true' : 'false'}
      data-private-browsing={privateBrowsing ? 'true' : 'false'}
      data-tab-dragging={tabDragging ? 'true' : 'false'}
      style={{
        WebkitAppRegion: 'no-drag',
        ...(nameMaxWidthPx === undefined
          ? {}
          : { '--profile-switcher-pill-button-max-width': `${nameMaxWidthPx}px` }),
      } as ProfileSwitcherPillStyle}
    >
      <button
        ref={buttonRef}
        type="button"
        className="profile-switcher-pill__button"
        style={{
          // Electron-only: Apple-style continuous "squircle" corners on top of
          // border-radius. `system-ui` resolves to 60% on macOS, 0% elsewhere.
          ['-electron-corner-smoothing' as string]: 'system-ui',
        }}
        onClick={() => {
          if (busy) return
          void handleClick()
        }}
        aria-haspopup="menu"
        aria-label={`Switch ${ariaProfileMode} (current: ${profileName})`}
      >
        {privateBrowsing ? (
          <HatGlasses
            className="profile-switcher-pill__private-icon"
            size={14}
            strokeWidth={1.8}
            aria-hidden="true"
          />
        ) : null}
        <span className="profile-switcher-pill__name" title={profileName}>
          {profileLabel}
        </span>
      </button>
      {children ? (
        <div className="profile-switcher-pill__pinned-tabs">
          {children}
        </div>
      ) : null}
    </div>
  )
}
