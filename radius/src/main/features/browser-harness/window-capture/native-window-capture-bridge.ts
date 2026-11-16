import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

export type NativeWindowCapture = {
  png: Buffer
  /** Which native path produced the frame: `screen-capture-kit` or `core-graphics`. */
  method: string
  width: number
  height: number
  pointWidth: number
  pointHeight: number
}

type NativeWindowCaptureModule = {
  captureWindow: (
    windowHandle: Buffer,
    maxPixelWidth: number,
    callback: (error: string | null, png: Buffer | null, info: Omit<NativeWindowCapture, 'png'> | null) => void,
  ) => void
}

let cachedModule: NativeWindowCaptureModule | null | undefined

function candidatePaths(): string[] {
  const electronProcess = process as NodeJS.Process & { resourcesPath?: string }
  const relative = join('native', 'macos-window-capture', 'build', 'Release', 'window_capture_bridge.node')
  const packaged = app?.isPackaged ? join(electronProcess.resourcesPath ?? process.cwd(), relative) : null
  const appPath = typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd()
  return [packaged, join(appPath, relative)].filter((value): value is string => Boolean(value))
}

function loadModule(): NativeWindowCaptureModule | null {
  if (process.platform !== 'darwin') return null
  if (cachedModule !== undefined) return cachedModule
  for (const candidate of candidatePaths()) {
    if (!existsSync(candidate)) continue
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedModule = require(candidate) as NativeWindowCaptureModule
      return cachedModule
    } catch (error) {
      console.error('[browser-shell] failed to load window capture bridge', error)
    }
  }
  cachedModule = null
  return cachedModule
}

export function isNativeWindowCaptureAvailable(): boolean {
  return Boolean(loadModule())
}

/** Captures one of this process's windows, native chrome included. Rejects with the native reason. */
export function captureNativeWindow(windowHandle: Buffer, maxPixelWidth: number): Promise<NativeWindowCapture> {
  const moduleRef = loadModule()
  if (!moduleRef) return Promise.reject(new Error('Window capture bridge is not built for this platform'))
  return new Promise((resolve, reject) => {
    moduleRef.captureWindow(windowHandle, maxPixelWidth, (error, png, info) => {
      if (error || !png || !info) reject(new Error(error ?? 'Window capture returned no image'))
      else resolve({ png, ...info })
    })
  })
}
