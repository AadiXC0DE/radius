import { ipcRenderer, type IpcRendererEvent } from 'electron'

import {
  CLOUD_ENV_BIND_VM_CHANNEL,
  CLOUD_ENV_GET_STATUS_CHANNEL,
  CLOUD_ENV_PREPARE_REVIEW_CHANNEL,
  CLOUD_ENV_SAVE_REVIEW_CHANNEL,
  CLOUD_VM_ATTACH_CONVERSATION_CHANNEL,
  CLOUD_VM_CREATE_CHANNEL,
  CLOUD_VM_DELETE_CHANNEL,
  CLOUD_VM_DETACH_CONVERSATION_CHANNEL,
  CLOUD_VM_GET_MACHINE_CHANNEL,
  CLOUD_VM_GET_SESSION_CHANNEL,
  CLOUD_VM_GET_TURN_CHANNEL,
  CLOUD_VM_HEALTH_CHANNEL,
  CLOUD_VM_LAUNCH_RADIUS_CHANNEL,
  CLOUD_VM_LIST_CHANNEL,
  CLOUD_VM_LIST_MACHINES_CHANNEL,
  CLOUD_VM_MACHINE_CHANGED_EVENT,
  CLOUD_VM_SESSION_CHANGED_EVENT,
  CLOUD_VM_SET_INITIAL_MACHINE_CHANNEL,
  CLOUD_VM_SET_KEYBOARD_CAPTURE_CHANNEL,
  CLOUD_VM_STOP_CHANNEL,
  CLOUD_VM_WAKE_CHANNEL,
  CLOUD_VM_WEBRTC_CLOSE_CHANNEL,
  CLOUD_VM_WEBRTC_ICE_EVENT,
  CLOUD_VM_WEBRTC_ICE_SEND_CHANNEL,
  CLOUD_VM_WEBRTC_OFFER_CHANNEL,
  type CloudEnvBindVmRequest,
  type CloudEnvBindVmResult,
  type CloudEnvReviewDraft,
  type CloudEnvSaveRequest,
  type CloudEnvSaveResult,
  type CloudEnvStatusSummary,
  type CloudMachinesSnapshot,
  type CloudVmHealthResult,
  type CloudVmSummary,
  type CloudVmTurnCredentialsResult,
  type CloudVmViewerSession,
  type CloudVmWebRtcIceEvent,
  type CloudVmWebRtcOfferResult,
  type ConversationMachineState,
} from '@shared/cloud-agents/viewer-contracts'

export const cloudVmApi = {
  list: () => ipcRenderer.invoke(CLOUD_VM_LIST_CHANNEL) as Promise<CloudVmSummary[]>,
  listMachines: () => ipcRenderer.invoke(CLOUD_VM_LIST_MACHINES_CHANNEL) as Promise<CloudMachinesSnapshot>,
  create: (input: { name?: string; identityTier?: 'agent_only' | 'subset' | 'full' }) =>
    ipcRenderer.invoke(CLOUD_VM_CREATE_CHANNEL, input) as Promise<CloudVmSummary | null>,
  wake: (vmId: string) => ipcRenderer.invoke(CLOUD_VM_WAKE_CHANNEL, vmId) as Promise<boolean>,
  stop: (vmId: string) => ipcRenderer.invoke(CLOUD_VM_STOP_CHANNEL, vmId) as Promise<boolean>,
  delete: (vmId: string) => ipcRenderer.invoke(CLOUD_VM_DELETE_CHANNEL, vmId) as Promise<boolean>,
  getHealth: (vmId: string) => ipcRenderer.invoke(CLOUD_VM_HEALTH_CHANNEL, vmId) as Promise<CloudVmHealthResult>,
  getConversationMachine: (conversationId: string) =>
    ipcRenderer.invoke(CLOUD_VM_GET_MACHINE_CHANNEL, conversationId) as Promise<ConversationMachineState>,
  setInitialMachine: (input: {
    conversationId: string
    kind: 'local' | 'other-mac' | 'cloud-mac'
    name?: string
    target?: string
    vmId?: string
  }) => ipcRenderer.invoke(CLOUD_VM_SET_INITIAL_MACHINE_CHANNEL, input) as Promise<ConversationMachineState>,
  getTurnCredentials: (vmId: string) =>
    ipcRenderer.invoke(CLOUD_VM_GET_TURN_CHANNEL, vmId) as Promise<CloudVmTurnCredentialsResult>,
  openWebRtcOffer: (input: { vmId: string; sdp: string }) =>
    ipcRenderer.invoke(CLOUD_VM_WEBRTC_OFFER_CHANNEL, input) as Promise<CloudVmWebRtcOfferResult>,
  sendWebRtcIce: (input: { sessionId: string; candidate: Record<string, unknown> }) =>
    ipcRenderer.invoke(CLOUD_VM_WEBRTC_ICE_SEND_CHANNEL, input) as Promise<boolean>,
  closeWebRtcSession: (sessionId: string) =>
    ipcRenderer.invoke(CLOUD_VM_WEBRTC_CLOSE_CHANNEL, sessionId) as Promise<boolean>,
  launchGuestRadius: (vmId: string) =>
    ipcRenderer.invoke(CLOUD_VM_LAUNCH_RADIUS_CHANNEL, vmId) as Promise<boolean>,
  getSession: (conversationId: string) =>
    ipcRenderer.invoke(CLOUD_VM_GET_SESSION_CHANNEL, conversationId) as Promise<CloudVmViewerSession | null>,
  attachConversation: (input: { conversationId: string; vmId: string; vmName: string }) =>
    ipcRenderer.invoke(CLOUD_VM_ATTACH_CONVERSATION_CHANNEL, input) as Promise<CloudVmViewerSession>,
  detachConversation: (conversationId: string) =>
    ipcRenderer.invoke(CLOUD_VM_DETACH_CONVERSATION_CHANNEL, conversationId) as Promise<boolean>,
  setKeyboardCapture: (active: boolean) =>
    ipcRenderer.invoke(CLOUD_VM_SET_KEYBOARD_CAPTURE_CHANNEL, active) as Promise<boolean>,
  getEnvironmentStatus: (projectPath: string) =>
    ipcRenderer.invoke(CLOUD_ENV_GET_STATUS_CHANNEL, projectPath) as Promise<CloudEnvStatusSummary>,
  prepareEnvironmentReview: (projectPath: string) =>
    ipcRenderer.invoke(CLOUD_ENV_PREPARE_REVIEW_CHANNEL, projectPath) as Promise<CloudEnvReviewDraft>,
  saveEnvironmentReview: (request: CloudEnvSaveRequest) =>
    ipcRenderer.invoke(CLOUD_ENV_SAVE_REVIEW_CHANNEL, request) as Promise<CloudEnvSaveResult>,
  bindEnvironmentToVm: (request: CloudEnvBindVmRequest) =>
    ipcRenderer.invoke(CLOUD_ENV_BIND_VM_CHANNEL, request) as Promise<CloudEnvBindVmResult>,
  onSessionChanged: (callback: (event: CloudVmViewerSession) => void) => {
    const handler = (_event: IpcRendererEvent, payload: CloudVmViewerSession) => callback(payload)
    ipcRenderer.on(CLOUD_VM_SESSION_CHANGED_EVENT, handler)
    return () => { ipcRenderer.removeListener(CLOUD_VM_SESSION_CHANGED_EVENT, handler) }
  },
  onMachineChanged: (callback: (event: ConversationMachineState) => void) => {
    const handler = (_event: IpcRendererEvent, payload: ConversationMachineState) => callback(payload)
    ipcRenderer.on(CLOUD_VM_MACHINE_CHANGED_EVENT, handler)
    return () => { ipcRenderer.removeListener(CLOUD_VM_MACHINE_CHANGED_EVENT, handler) }
  },
  onWebRtcIce: (callback: (event: CloudVmWebRtcIceEvent) => void) => {
    const handler = (_event: IpcRendererEvent, payload: CloudVmWebRtcIceEvent) => callback(payload)
    ipcRenderer.on(CLOUD_VM_WEBRTC_ICE_EVENT, handler)
    return () => { ipcRenderer.removeListener(CLOUD_VM_WEBRTC_ICE_EVENT, handler) }
  },
}
