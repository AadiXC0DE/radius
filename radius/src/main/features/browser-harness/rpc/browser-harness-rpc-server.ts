import { browserHarnessService } from './browser-harness-service.ts'
import { webContents } from 'electron'
import { getBrowserPageSession } from '../page-session/index.ts'
import { subscribeRecordingGeometryHistory } from '../page-session/recording-geometry-history.ts'
import {
  BrowserHarnessRpcServer,
  type BrowserHarnessRpcConfig,
  type BrowserHarnessRpcPayload as BrowserHarnessRpcCorePayload,
} from './browser-harness-rpc-core.ts'
import type { BrowserHarnessRpcPayload } from './browser-harness-service.ts'

export type { BrowserHarnessRpcConfig }

export const browserHarnessRpcServer = new BrowserHarnessRpcServer(
  (payload: BrowserHarnessRpcCorePayload) => browserHarnessService.handleRpc(payload as BrowserHarnessRpcPayload),
  (targetId, send) => {
    if (process.env.INSPECTOR_AGENT_HARNESS !== '1') throw new Error('Recording transport is disabled.')
    const target = webContents.fromDevToolsTargetId(targetId)
    if (!target || target.isDestroyed()) throw new Error('Recording target is closed.')
    const history = getBrowserPageSession(target).recordingGeometryHistory
    return subscribeRecordingGeometryHistory(history, send, () => target.isDestroyed())
  },
)
