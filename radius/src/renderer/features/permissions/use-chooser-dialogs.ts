import * as React from 'react'


import {
  RendererChooserDialogService,
  type RendererChooserDialogTarget,
} from './renderer-chooser-dialog-service'

/**
 * Compatibility adapter for explicit DOM-hosted/page-popup layouts.
 * Native viewport-hosting windows bind their visible WebContents directly to
 * the window-lifetime RendererChooserDialogService instead.
 */
export function useChooserDialogs(target: RendererChooserDialogTarget | null): void {
  React.useEffect(() => {
    if (!target) return
    const service = new RendererChooserDialogService()
    service.updateTargets([target])
    service.start()
    return () => service.stop()
  }, [target])
}
