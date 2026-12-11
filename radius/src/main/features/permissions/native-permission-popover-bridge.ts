// macOS NSPopover bridge for embedder-owned permission prompts.
//
// The renderer fires a `cv.permissions.addEventListener('<kind>', ...)`
// event when a guest page requests a permission. Browser-shell's renderer
// forwards the request to the main process, which calls into this native
// module to pop a real NSPopover anchored to the address-bar indicator
// icon — pixel-identical to Safari's native UX.
//
// JavaScript surface (mirrors macos-tab-tearout-preview's pattern):
//
//   showPermissionPopover(promptId, sourceWindowHandle, payload, onResolve)
//     - promptId            unique per-prompt id (used by hide())
//     - sourceWindowHandle  Buffer from BrowserWindow.getNativeWindowHandle()
//     - payload             { host, kind, anchorRect: {x,y,w,h} }   // local view coords
//     - onResolve           (decision: 'allow' | 'not-now' | 'dismiss') => void
//   hidePermissionPopover(promptId): boolean
//     - programmatic dismissal (tab nav cancel, embedder-side cleanup)
//
// The bridge is a thin loader; all behavior lives in the .mm so we can
// guarantee the popover renders entirely on the main thread.

import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

import type {
  PermissionPopoverKind,
  PermissionPromptBrowserSurface,
} from '@shared/permissions/contracts'

type PopoverDecision = 'allow' | 'not-now' | 'dismiss'

type AnchorRect = {
  x: number
  y: number
  width: number
  height: number
}

export type PermissionPopoverPayload = {
  /** Display hostname (e.g. 'browserleaks.com'). Falls back to "This site". */
  host: string
  /** Catalog kind without the `permission-` prefix (e.g. 'geolocation'). */
  kind: PermissionPopoverKind
  /**
   * Anchor rect in the source view's local coordinate space (DOM coords:
   * origin top-left). The renderer computes this by taking the indicator
   * icon's getBoundingClientRect and reporting it directly — the native
   * side handles the y-flip when the source view isn't flipped.
  */
  anchorRect: AnchorRect
  browserSurface?: PermissionPromptBrowserSurface
}

type NativePermissionPopoverModule = {
  showPermissionPopover: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (decision: string) => void,
  ) => boolean
  hidePermissionPopover: (promptId: string) => boolean
}

export type NativePermissionPopoverBridge = {
  isAvailable: () => boolean
  showPermissionPopover: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: PermissionPopoverPayload,
  ) => Promise<PopoverDecision>
  hidePermissionPopover: (promptId: string) => boolean
}

let cachedBridgeModule: NativePermissionPopoverModule | null | undefined

const PERMISSION_SITE_TRACE_ENABLED = process.env.RADIUS_PERMISSION_SITE_TRACE === '1'

function tracePermissionSiteNativeBridge(
  message: string,
  data: Record<string, unknown> = {},
): void {
  if (!PERMISSION_SITE_TRACE_ENABLED) return
  console.info('[permission-site-trace][radius.main.native-permission-bridge]', message, data)
}

function getCandidatePaths(): string[] {
  const moduleRelativePath = join(
    'native',
    'macos-permission-popover',
    'build',
    'Release',
    'permission_popover_bridge.node',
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

function loadBridgeModule(): NativePermissionPopoverModule | null {
  if (process.platform !== 'darwin') {
    tracePermissionSiteNativeBridge('native bridge unavailable on platform', {
      platform: process.platform,
    })
    return null
  }
  if (cachedBridgeModule !== undefined) return cachedBridgeModule

  for (const candidatePath of getCandidatePaths()) {
    if (!existsSync(candidatePath)) {
      tracePermissionSiteNativeBridge('native bridge candidate missing', {
        candidatePath,
      })
      continue
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedBridgeModule = require(candidatePath) as NativePermissionPopoverModule
      tracePermissionSiteNativeBridge('native bridge loaded', {
        candidatePath,
      })
      return cachedBridgeModule
    } catch (error) {
      console.error(
        '[browser-shell] failed to load permission popover bridge',
        error,
      )
      tracePermissionSiteNativeBridge('native bridge load failed', {
        candidatePath,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  cachedBridgeModule = null
  tracePermissionSiteNativeBridge('native bridge unavailable after candidate scan')
  return cachedBridgeModule
}

export function getNativePermissionPopoverBridge(): NativePermissionPopoverBridge {
  const module = loadBridgeModule()
  return {
    isAvailable: () => Boolean(module),
    showPermissionPopover: async (promptId, sourceWindowHandle, payload) => {
      tracePermissionSiteNativeBridge('showPermissionPopover called', {
        promptId,
        kind: payload?.kind,
        host: payload?.host,
        anchorRect: payload?.anchorRect,
        hasModule: Boolean(module),
        handleBytes: sourceWindowHandle?.byteLength,
      })
      if (!module) return 'dismiss'
      return await new Promise<PopoverDecision>((resolve) => {
        let resolved = false
        const settle = (value: PopoverDecision) => {
          if (resolved) return
          resolved = true
          tracePermissionSiteNativeBridge('showPermissionPopover settled', {
            promptId,
            kind: payload?.kind,
            decision: value,
          })
          resolve(value)
        }
        const ok = module.showPermissionPopover(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
          (decision: string) => {
            if (decision === 'allow' || decision === 'not-now') {
              settle(decision)
            } else {
              settle('dismiss')
            }
          },
        )
        tracePermissionSiteNativeBridge('native showPermissionPopover returned', {
          promptId,
          kind: payload?.kind,
          ok,
        })
        if (!ok) settle('dismiss')
      })
    },
    hidePermissionPopover: (promptId) => {
      const ok = Boolean(module?.hidePermissionPopover(promptId))
      tracePermissionSiteNativeBridge('hidePermissionPopover called', {
        promptId,
        hasModule: Boolean(module),
        ok,
      })
      return ok
    },
  }
}
