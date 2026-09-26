import * as React from 'react'

import type { ChatInternalPageBridgeAuxiliarySurface } from '@renderer/features/tabs/runtime/renderer-chat-internal-page-bridge-service'
import { rendererNativeSidechatSurfaceService } from './renderer-native-sidechat-surface-service'

/** Read-only React adapter for the window-lifetime sidechat service. */
export function useNativeSidechatContentSurface(): ChatInternalPageBridgeAuxiliarySurface | null {
  return React.useSyncExternalStore(
    rendererNativeSidechatSurfaceService.subscribe,
    rendererNativeSidechatSurfaceService.getSnapshot,
    rendererNativeSidechatSurfaceService.getSnapshot,
  )
}
