import * as React from 'react'

import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { buildProfileFrameStyle } from '@renderer/features/profiles/lib/profile-frame-style'
import { rendererWindowContextStore } from '@renderer/features/native-shell/renderer-window-context-store'
import { resolveProfileColor } from '@shared/profiles/palette'
import type { PwaWindowContext } from '@shared/pwa/contracts'

function isCssHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
}

export function buildPwaFrameStyle(
  baseStyle: React.CSSProperties,
  context: PwaWindowContext,
): React.CSSProperties {
  if (context.mode !== 'pwa') return baseStyle
  const themeColor = isCssHexColor(context.themeColor) ? context.themeColor : undefined
  const backgroundColor = isCssHexColor(context.backgroundColor) ? context.backgroundColor : undefined
  return {
    ...baseStyle,
    ...(themeColor
      ? {
          ['--pwa-theme-color' as string]: themeColor,
          ['--profile-color' as string]: themeColor,
          ['--profile-loader-color' as string]: themeColor,
        }
      : {}),
    ...(backgroundColor
      ? {
          ['--pwa-background-color' as string]: backgroundColor,
          ['--pane-bg' as string]: backgroundColor,
          ['--pane-bg-solid' as string]: backgroundColor,
        }
      : {}),
  }
}

export function useBrowserWindowFramePresentation() {
  const currentProfile = useCurrentProfile()
  const windowContext = React.useSyncExternalStore(
    rendererWindowContextStore.subscribe,
    rendererWindowContextStore.getSnapshot,
    rendererWindowContextStore.getSnapshot,
  ).context
  const profileColor = resolveProfileColor(currentProfile)
  const profileFrameStyle = React.useMemo(
    () => buildProfileFrameStyle(profileColor.hex, profileColor.isSpaceColor ? '' : profileColor.id),
    [profileColor.hex, profileColor.id, profileColor.isSpaceColor],
  )
  const frameStyle = React.useMemo(
    () => buildPwaFrameStyle(profileFrameStyle, windowContext),
    [profileFrameStyle, windowContext],
  )

  return {
    currentProfile,
    frameStyle,
    privateBrowsing: currentProfile?.offTheRecord === true,
    windowContext,
  }
}
