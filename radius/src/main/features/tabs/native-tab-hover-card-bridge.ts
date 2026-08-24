// macOS NSPopover bridge for the tab hover card.
//
// The renderer asks the main process to surface a rich card under a
// tab in the tab strip after a brief hover. The card replaces the
// React-rendered HTML tooltip used previously — an HTML tooltip can't
// float over the embedded Chromium contentview (which is its own
// NSView and paints above the renderer), but an NSPopover can.

import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

/**
 * `below` (default) drops the card under the anchor with centerlines
 * aligned. `right` puts the card to the right of the anchor, top-
 * aligned. Native reads this from the JSON payload and chooses the
 * right position math.
 */
export type TabHoverCardPlacement = 'below' | 'right'

export type TabHoverCardPreviewItem = {
  title: string
  url: string
  host?: string
  symbolName?: string
  hostIconName?: 'git-branch'
  diffStats?: {
    additions: number
    deletions: number
  }
}

export type TabHoverCardPayload = {
  /**
   * Anchor rect in the source view's local coordinate space (DOM
   * coords: origin top-left). The native side handles the y-flip
   * when the source view is non-flipped.
   */
  anchorRect: { x: number; y: number; width: number; height: number }
  coordinateSpace?: 'view' | 'screen'
  title: string
  url: string
  host: string
  faviconDataUri?: string | null
  items?: TabHoverCardPreviewItem[]
  pinned?: boolean
  showChatAction?: boolean
  showBookmarkAction?: boolean
  bookmarkFilled?: boolean
  placement?: TabHoverCardPlacement
}

export type TabHoverCardUpdatePayload = {
  title: string
  url: string
  host: string
  faviconDataUri?: string | null
  items?: TabHoverCardPreviewItem[]
  pinned?: boolean
  bookmarkFilled?: boolean
}

type TabHoverCardButtonAnchorRect = {
  x: number
  y: number
  width: number
  height: number
}

type NativeTabHoverCardModule = {
  showTabHoverCard: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (resultJson: string) => void,
  ) => boolean
  updateTabHoverCard: (promptId: string, payloadJson: string) => boolean
  hideTabHoverCard: (promptId: string) => boolean
}

export type NativeTabHoverCardBridge = {
  isAvailable: () => boolean
  showTabHoverCard: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: TabHoverCardPayload,
    handlers?: {
      onButtonAction?: (
        buttonId: string,
        action: 'click' | 'hover-enter' | 'hover-leave',
        buttonAnchorRect?: TabHoverCardButtonAnchorRect,
      ) => void
      onHoverChange?: (hovered: boolean) => void
    },
  ) => boolean
  updateTabHoverCard: (promptId: string, payload: TabHoverCardUpdatePayload) => boolean
  hideTabHoverCard: (promptId: string) => boolean
}

let cachedBridgeModule: NativeTabHoverCardModule | null | undefined

function getCandidatePaths(): string[] {
  const moduleRelativePath = join(
    'native',
    'macos-tab-hover-card',
    'build',
    'Release',
    'tab_hover_card_bridge.node',
  )

  const packagedCandidate = app?.isPackaged
    ? join(process.resourcesPath, moduleRelativePath)
    : null

  const appPath =
    typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd()
  const devCandidate = join(appPath, moduleRelativePath)

  return [packagedCandidate, devCandidate].filter(
    (value): value is string => Boolean(value),
  )
}

function loadBridgeModule(): NativeTabHoverCardModule | null {
  if (process.platform !== 'darwin') return null
  if (cachedBridgeModule !== undefined) return cachedBridgeModule

  for (const candidatePath of getCandidatePaths()) {
    if (!existsSync(candidatePath)) continue
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedBridgeModule = require(candidatePath) as NativeTabHoverCardModule
      return cachedBridgeModule
    } catch (error) {
      console.error(
        '[browser-shell] failed to load tab hover card bridge',
        error,
      )
    }
  }

  cachedBridgeModule = null
  return cachedBridgeModule
}

export function getNativeTabHoverCardBridge(): NativeTabHoverCardBridge {
  const moduleRef = loadBridgeModule()
  return {
    isAvailable: () => Boolean(moduleRef),
    showTabHoverCard: (promptId, sourceWindowHandle, payload, handlers) => {
      if (!moduleRef) return false
      return moduleRef.showTabHoverCard(
        promptId,
        sourceWindowHandle,
        JSON.stringify(payload),
        (resultJson: string) => {
          try {
            const parsed = JSON.parse(resultJson) as {
              action?: string
              anchorRect?: Partial<TabHoverCardButtonAnchorRect> | null
              buttonId?: string | null
            }
            const action = parsed?.action
            const anchorRect = parsed?.anchorRect
            const buttonAnchorRect =
              anchorRect &&
              typeof anchorRect.x === 'number' &&
              typeof anchorRect.y === 'number' &&
              typeof anchorRect.width === 'number' &&
              typeof anchorRect.height === 'number'
                ? {
                    x: anchorRect.x,
                    y: anchorRect.y,
                    width: anchorRect.width,
                    height: anchorRect.height,
                  }
                : undefined
            if (action === 'button-click') {
              if (!handlers?.onButtonAction) return
              const buttonId = typeof parsed?.buttonId === 'string' ? parsed.buttonId : ''
              handlers.onButtonAction(buttonId, 'click', buttonAnchorRect)
              return
            }
            if (action === 'button-hover-enter' || action === 'button-hover-leave') {
              if (!handlers?.onButtonAction) return
              const buttonId = typeof parsed?.buttonId === 'string' ? parsed.buttonId : ''
              handlers.onButtonAction(
                buttonId,
                action === 'button-hover-enter' ? 'hover-enter' : 'hover-leave',
                buttonAnchorRect,
              )
              return
            }
            if (action === 'card-hover-enter') {
              handlers?.onHoverChange?.(true)
              return
            }
            if (action === 'card-hover-leave') {
              handlers?.onHoverChange?.(false)
              return
            }
          } catch {
            // Best-effort — events are advisory; a malformed payload
            // should not crash the bridge.
          }
        },
      )
    },
    updateTabHoverCard: (promptId, payload) => {
      if (!moduleRef) return false
      return moduleRef.updateTabHoverCard(promptId, JSON.stringify(payload))
    },
    hideTabHoverCard: (promptId) => Boolean(moduleRef?.hideTabHoverCard(promptId)),
  }
}
