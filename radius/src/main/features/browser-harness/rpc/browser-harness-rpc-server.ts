import { browserHarnessService } from './browser-harness-service.ts'
import {
  BrowserHarnessRpcServer,
  type BrowserHarnessRpcConfig,
  type BrowserHarnessRpcPayload as BrowserHarnessRpcCorePayload,
} from './browser-harness-rpc-core.ts'
import type { BrowserHarnessRpcPayload } from './browser-harness-service.ts'

export type { BrowserHarnessRpcConfig }

export const browserHarnessRpcServer = new BrowserHarnessRpcServer((payload: BrowserHarnessRpcCorePayload) => (
  browserHarnessService.handleRpc(payload as BrowserHarnessRpcPayload)
))
