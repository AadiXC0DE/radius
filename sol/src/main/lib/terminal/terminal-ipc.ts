import { ipcMain } from 'electron'

import {
  TERMINAL_LIST_CHANNEL,
  TERMINAL_RESIZE_CHANNEL,
  TERMINAL_START_CHANNEL,
  TERMINAL_STOP_CHANNEL,
  TERMINAL_STOP_SESSION_CHANNEL,
  TERMINAL_WRITE_CHANNEL,
  type BrowserShellTerminalActionResponse,
  type BrowserShellTerminalListRequest,
  type BrowserShellTerminalResizeRequest,
  type BrowserShellTerminalSnapshot,
  type BrowserShellTerminalStartRequest,
  type BrowserShellTerminalStartResponse,
  type BrowserShellTerminalStopRequest,
  type BrowserShellTerminalStopSessionRequest,
  type BrowserShellTerminalWriteRequest,
} from '@shared/terminal/contracts'
import { browserShellTerminalService } from './terminal-service.ts'

export function registerTerminalHandlers(): void {
  ipcMain.handle(
    TERMINAL_START_CHANNEL,
    (_event, request: BrowserShellTerminalStartRequest): BrowserShellTerminalStartResponse =>
      browserShellTerminalService.start(request),
  )
  ipcMain.handle(
    TERMINAL_WRITE_CHANNEL,
    (_event, request: BrowserShellTerminalWriteRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.write(request),
  )
  ipcMain.handle(
    TERMINAL_RESIZE_CHANNEL,
    (_event, request: BrowserShellTerminalResizeRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.resize(request),
  )
  ipcMain.handle(
    TERMINAL_STOP_CHANNEL,
    (_event, request: BrowserShellTerminalStopRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.stop(request.terminalId),
  )
  ipcMain.handle(
    TERMINAL_STOP_SESSION_CHANNEL,
    (_event, request: BrowserShellTerminalStopSessionRequest): BrowserShellTerminalActionResponse =>
      browserShellTerminalService.stopSession(request),
  )
  ipcMain.handle(
    TERMINAL_LIST_CHANNEL,
    (_event, request?: BrowserShellTerminalListRequest): BrowserShellTerminalSnapshot[] =>
      browserShellTerminalService.list(request),
  )
}
