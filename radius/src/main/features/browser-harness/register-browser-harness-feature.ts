import { registerBrowserHarnessCursorHandlers } from './cursor/browser-harness-cursor.ts'
import { registerAgentHarnessIpcHandlers } from './rpc/agent-harness-ipc.ts'

export function registerBrowserHarnessFeature(): void {
  registerAgentHarnessIpcHandlers()
  registerBrowserHarnessCursorHandlers()
}

export { buildBrowserHarnessPromptHint } from './rpc/browser-harness-service.ts'
export { browserHarnessRpcServer } from './rpc/browser-harness-rpc-server.ts'
