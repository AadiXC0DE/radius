import { useLayoutEffect } from 'react'
import type { TabManager } from '../runtime/tab-manager'

export function useTabManagerLifecycle(manager: TabManager): void {
  useLayoutEffect(() => {
    manager.connect()
    return () => manager.disconnect()
  }, [manager])
}
