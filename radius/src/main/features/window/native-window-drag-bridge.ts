// Loader for the macOS native window-drag bridge.
//
// The renderer asks AppKit to take over the active mouse-down so it can
// move the window with native semantics (edge snapping, multi-monitor,
// double-click-titlebar zoom). The native module lives at
// `radius/native/macos-window-drag` and exposes a single function:
//
//   beginWindowDrag(sourceWindowHandle: Buffer) -> bool
//
// On non-macOS platforms (and in dev builds where the module hasn't
// been compiled yet) this loader returns `isAvailable: false` and every
// call no-ops cleanly so the renderer can fall back to the CSS
// `-webkit-app-region: drag` region for empty-space dragging.

import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'
import type { NativeBrowserShellRect } from '@shared/native-shell/contracts'

type NativeWindowDragModule = {
  beginPageWindowDrag: (sourceWindowHandle: Buffer, x: number, y: number, width: number, height: number) => boolean
  beginWindowDrag: (
    sourceWindowHandle: Buffer,
    screenX: number,
    screenY: number,
  ) => boolean
}

export type NativeWindowDragBridge = {
  beginPageWindowDrag: (sourceWindowHandle: Buffer, screenRect: NativeBrowserShellRect) => boolean
  isAvailable: () => boolean
  beginWindowDrag: (
    sourceWindowHandle: Buffer,
    screenX: number,
    screenY: number,
  ) => boolean
}

let cachedBridgeModule: NativeWindowDragModule | null | undefined

function getCandidatePaths(): string[] {
  const moduleRelativePath = join(
    'native',
    'macos-window-drag',
    'build',
    'Release',
    'window_drag_bridge.node',
  )

  // `process.resourcesPath` is added by Electron at runtime but isn't
  // on the @types/node `Process` shape this tsconfig resolves; cast at
  // the read site to keep the rest of the file type-safe.
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string })
    .resourcesPath
  const packagedCandidate = app?.isPackaged && resourcesPath
    ? join(resourcesPath, moduleRelativePath)
    : null

  const appPath =
    typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd()
  const devCandidate = join(appPath, moduleRelativePath)

  return [packagedCandidate, devCandidate].filter(
    (value): value is string => Boolean(value),
  )
}

function loadBridgeModule(): NativeWindowDragModule | null {
  if (process.platform !== 'darwin') return null
  if (cachedBridgeModule !== undefined) return cachedBridgeModule

  for (const candidatePath of getCandidatePaths()) {
    if (!existsSync(candidatePath)) continue
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedBridgeModule = require(candidatePath) as NativeWindowDragModule
      return cachedBridgeModule
    } catch (error) {
      console.error('[browser-shell] failed to load window drag bridge', error)
    }
  }

  cachedBridgeModule = null
  return cachedBridgeModule
}

export function getNativeWindowDragBridge(): NativeWindowDragBridge {
  const moduleRef = loadBridgeModule()
  return {
    isAvailable: () => Boolean(moduleRef),
    beginPageWindowDrag: (handle, rect) => {
      if (!moduleRef) return false
      try {
        return moduleRef.beginPageWindowDrag(handle, rect.x, rect.y, rect.width, rect.height)
      } catch (error) {
        console.error('[browser-shell] page window drag begin failed', error)
        return false
      }
    },
    beginWindowDrag: (sourceWindowHandle, screenX, screenY) => {
      if (!moduleRef) return false
      try {
        return moduleRef.beginWindowDrag(sourceWindowHandle, screenX, screenY)
      } catch (error) {
        console.error('[browser-shell] window drag begin failed', error)
        return false
      }
    },
  }
}
