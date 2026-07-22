import { app, protocol } from 'electron'

import { SOL_WEBUI_PRIVILEGED_SCHEME } from '@shared/sol-webui-resource-bundles'

let registered = false

/**
 * Declare the fixed Sol product scheme before Electron becomes ready.
 *
 * Route handlers and bridge allowlists remain session-scoped and are installed
 * after ready by the resource-bundle loader. Chromium security privileges are
 * process-global and must exist before any profile can navigate to `sol://`.
 */
export function registerSolWebUiSchemeBeforeReady(): void {
  if (registered) return
  if (app.isReady()) {
    throw new Error('Sol WebUI scheme registration must run before app is ready')
  }
  protocol.registerSchemesAsPrivileged([SOL_WEBUI_PRIVILEGED_SCHEME])
  registered = true
}
