import { registerBrowserHarnessCursorHandlers } from './cursor/browser-harness-cursor.ts'
import { registerAgentHarnessIpcHandlers } from './rpc/agent-harness-ipc.ts'
import { registerBrowserHarnessPaneResizeHandlers } from './session/pane-resize-events.ts'

export function registerBrowserHarnessFeature(): void {
  registerAgentHarnessIpcHandlers()
  registerBrowserHarnessCursorHandlers()
  registerBrowserHarnessPaneResizeHandlers()
}

export { buildBrowserHarnessPromptHint } from './rpc/browser-harness-service.ts'
export { browserHarnessRpcServer } from './rpc/browser-harness-rpc-server.ts'
