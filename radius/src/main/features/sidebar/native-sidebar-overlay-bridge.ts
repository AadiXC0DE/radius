import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

import type { SidebarOverlayShowRequest } from '@shared/sidebar-overlay/contracts'

type NativeSidebarOverlayModule = {
  showSidebarOverlay: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onIntent: (resultJson: string) => void,
  ) => boolean
  hideSidebarOverlay: (promptId: string) => boolean
  setSidebarOverlaySuppressedForNativeTarget: (suppressed: boolean) => boolean
}

export type SidebarOverlayIntent = {
  action:
    | 'select'
    | 'dismiss'
    | 'new-tab'
    | 'close-tab'
    | 'profile-menu'
    | 'tab-search'
    | 'drag-prime'
    | 'drag-begin-preview'
    | 'drag-update'
    | 'drag-reorder'
    | 'drag-lift'
    | 'drag-return'
    | 'drag-end'
    | 'drag-cancel'
    | 'target-layout'
  tabId: number | null
  screenX: number | null
  screenY: number | null
  width: number | null
  height: number | null
  phase: 'pressed' | 'reordering' | 'lifting' | null
  targetIndex: number | null
  pointer: { x: number; y: number } | null
  tabRect: { x: number; y: number; width: number; height: number } | null
  stripRect: { x: number; y: number; width: number; height: number } | null
  releasedOutside: boolean | null
  tabBarRect: { x: number; y: number; width: number; height: number } | null
  slots: Array<{ tabId: number; rect: { x: number; y: number; width: number; height: number } }> | null
}

export type NativeSidebarOverlayBridge = {
  isAvailable: () => boolean
  showSidebarOverlay: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: SidebarOverlayShowRequest,
    onIntent: (intent: SidebarOverlayIntent) => void,
  ) => boolean
  hideSidebarOverlay: (promptId: string) => boolean
  setSuppressedForNativeTarget: (suppressed: boolean) => boolean
}

let cachedBridgeModule: NativeSidebarOverlayModule | null | undefined

function getCandidatePaths(): string[] {
  const moduleRelativePath = join(
    'native',
    'macos-sidebar-overlay',
    'build',
    'Release',
    'sidebar_overlay_bridge.node',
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

function loadBridgeModule(): NativeSidebarOverlayModule | null {
  if (process.platform !== 'darwin') return null
  if (cachedBridgeModule !== undefined) return cachedBridgeModule
  for (const candidatePath of getCandidatePaths()) {
    if (!existsSync(candidatePath)) continue
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedBridgeModule = require(candidatePath) as NativeSidebarOverlayModule
      return cachedBridgeModule
    } catch (error) {
      console.error('[browser-shell] failed to load sidebar overlay bridge', error)
    }
  }
  cachedBridgeModule = null
  return cachedBridgeModule
}

function parseIntent(json: string): SidebarOverlayIntent {
  try {
    const parsed = JSON.parse(json) as Partial<SidebarOverlayIntent>
    const action: SidebarOverlayIntent['action'] =
      parsed.action === 'select' ||
      parsed.action === 'new-tab' ||
      parsed.action === 'close-tab' ||
      parsed.action === 'profile-menu' ||
      parsed.action === 'tab-search' ||
      parsed.action === 'drag-prime' ||
      parsed.action === 'drag-begin-preview' ||
      parsed.action === 'drag-update' ||
      parsed.action === 'drag-reorder' ||
      parsed.action === 'drag-lift' ||
      parsed.action === 'drag-return' ||
      parsed.action === 'drag-end' ||
      parsed.action === 'drag-cancel' ||
      parsed.action === 'target-layout'
        ? parsed.action
        : 'dismiss'
    const tabId =
      typeof parsed.tabId === 'number' && Number.isFinite(parsed.tabId)
        ? parsed.tabId
        : null
    const screenX =
      typeof parsed.screenX === 'number' && Number.isFinite(parsed.screenX)
        ? parsed.screenX
        : null
    const screenY =
      typeof parsed.screenY === 'number' && Number.isFinite(parsed.screenY)
        ? parsed.screenY
        : null
    const width =
      typeof parsed.width === 'number' && Number.isFinite(parsed.width)
        ? parsed.width
        : null
    const height =
      typeof parsed.height === 'number' && Number.isFinite(parsed.height)
        ? parsed.height
        : null
    const phase =
      parsed.phase === 'pressed' || parsed.phase === 'reordering' || parsed.phase === 'lifting'
        ? parsed.phase
        : null
    const targetIndex =
      typeof parsed.targetIndex === 'number' && Number.isFinite(parsed.targetIndex)
        ? parsed.targetIndex
        : null
    const readPoint = (value: unknown): { x: number; y: number } | null => {
      const candidate = value as Partial<{ x: unknown; y: unknown }> | null
      return candidate &&
        typeof candidate.x === 'number' &&
        Number.isFinite(candidate.x) &&
        typeof candidate.y === 'number' &&
        Number.isFinite(candidate.y)
        ? { x: candidate.x, y: candidate.y }
        : null
    }
    const readRect = (
      value: unknown,
    ): { x: number; y: number; width: number; height: number } | null => {
      const candidate = value as Partial<{
        x: unknown
        y: unknown
        width: unknown
        height: unknown
      }> | null
      return candidate &&
        typeof candidate.x === 'number' &&
        Number.isFinite(candidate.x) &&
        typeof candidate.y === 'number' &&
        Number.isFinite(candidate.y) &&
        typeof candidate.width === 'number' &&
        Number.isFinite(candidate.width) &&
        typeof candidate.height === 'number' &&
        Number.isFinite(candidate.height)
        ? { x: candidate.x, y: candidate.y, width: candidate.width, height: candidate.height }
        : null
    }
    const releasedOutside =
      typeof parsed.releasedOutside === 'boolean' ? parsed.releasedOutside : null
    const rawSlots = Array.isArray(parsed.slots) ? parsed.slots : null
    const slots = rawSlots
      ? rawSlots
          .map((slot) => {
            const candidate = slot as Partial<{ tabId: unknown; rect: unknown }>
            const rect = readRect(candidate.rect)
            return typeof candidate.tabId === 'number' && Number.isFinite(candidate.tabId) && rect
              ? { tabId: candidate.tabId, rect }
              : null
          })
          .filter((slot): slot is NonNullable<typeof slot> => Boolean(slot))
      : null
    return {
      action,
      tabId,
      screenX,
      screenY,
      width,
      height,
      phase,
      targetIndex,
      pointer: readPoint(parsed.pointer),
      tabRect: readRect(parsed.tabRect),
      stripRect: readRect(parsed.stripRect),
      releasedOutside,
      tabBarRect: readRect(parsed.tabBarRect),
      slots,
    }
  } catch {
    return {
      action: 'dismiss',
      tabId: null,
      screenX: null,
      screenY: null,
      width: null,
      height: null,
      phase: null,
      targetIndex: null,
      pointer: null,
      tabRect: null,
      stripRect: null,
      releasedOutside: null,
      tabBarRect: null,
      slots: null,
    }
  }
}

export function getNativeSidebarOverlayBridge(): NativeSidebarOverlayBridge {
  const moduleRef = loadBridgeModule()
  return {
    isAvailable: () => Boolean(moduleRef),
    showSidebarOverlay: (promptId, sourceWindowHandle, payload, onIntent) => {
      if (!moduleRef) return false
      try {
        return moduleRef.showSidebarOverlay(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
          (resultJson: string) => onIntent(parseIntent(resultJson)),
        )
      } catch (error) {
        console.error('[browser-shell] sidebar overlay show failed', error)
        return false
      }
    },
    hideSidebarOverlay: (promptId) => {
      if (!moduleRef) return false
      try {
        return moduleRef.hideSidebarOverlay(promptId)
      } catch (error) {
        console.error('[browser-shell] sidebar overlay hide failed', error)
        return false
      }
    },
    setSuppressedForNativeTarget: (suppressed) => {
      if (!moduleRef) return false
      try {
        return moduleRef.setSidebarOverlaySuppressedForNativeTarget(suppressed)
      } catch (error) {
        console.error('[browser-shell] sidebar overlay target suppression failed', error)
        return false
      }
    },
  }
}
