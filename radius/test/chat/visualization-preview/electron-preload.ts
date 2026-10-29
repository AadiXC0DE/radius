import { contextBridge, ipcRenderer } from 'electron'
import { CHAT_VISUALIZATION_LOAD, CHAT_VISUALIZATION_SAVE_STATE, CHAT_VISUALIZATION_PREPARE_FRAME, CHAT_VISUALIZATION_RELEASE_FRAME, type ChatVisualizationApi } from '../../../src/shared/chat/visualization-contracts'
if (process.isMainFrame) contextBridge.exposeInMainWorld('browserShell', { visualizations: {
  load: request => ipcRenderer.invoke(CHAT_VISUALIZATION_LOAD, request),
  saveState: request => ipcRenderer.invoke(CHAT_VISUALIZATION_SAVE_STATE, request),
  prepareFrame: request => ipcRenderer.invoke(CHAT_VISUALIZATION_PREPARE_FRAME, request),
  releaseFrame: request => ipcRenderer.invoke(CHAT_VISUALIZATION_RELEASE_FRAME, request),
} satisfies ChatVisualizationApi })
