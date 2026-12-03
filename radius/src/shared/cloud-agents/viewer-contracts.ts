export type CloudVmIceServer = {
  urls: string | string[]
  username?: string
  credential?: string
}

export type CloudVmSummary = {
  id: string
  name: string
  state: 'creating' | 'creating_failed' | 'starting' | 'running' | 'stopping' | 'stopped' | 'deleting' | 'pruned'
  identityTier: 'agent_only' | 'subset' | 'full'
  gceZone: string
  createdAt: number
  lastActiveAt: number
}

export type CloudVmViewerSession = {
  conversationId: string
  vmId: string
  vmName: string
  state: 'connecting' | 'live' | 'offline' | 'error'
  error?: string
}

export type CloudVmTurnCredentialsResult = {
  vmId: string
  iceServers: CloudVmIceServer[]
}

export type CloudVmWebRtcOfferResult = {
  sessionId: string
  sdp: string
  iceServers: CloudVmIceServer[]
  candidates?: Array<Record<string, unknown>>
}

export type CloudVmWebRtcIceEvent = {
  vmId: string
  sessionId: string
  candidate: Record<string, unknown>
}

export type CloudVmHealthResult = {
  vmId: string
  online: boolean
  hasTokens: boolean
  shellReady?: boolean
  desktopReady: boolean
}

export type CloudMachineOption = {
  kind: 'other-mac' | 'cloud-mac'
  name: string
  target: string
  vmId?: string
  state?: CloudVmSummary['state']
}

export type CloudMachinesSnapshot = {
  enabled: boolean
  machines: CloudMachineOption[]
}

export type ConversationMachineState = {
  conversationId: string
  kind: 'local' | 'other-mac' | 'cloud-mac'
  name: string
  target?: string
  vmId?: string
  /** Current local working directory when moved locally via `switch_workspace("local", path)`. */
  cwd?: string
}

export type CloudEnvPlacement = 'on_machine' | 'on_proxy' | 'omit'
export type CloudEnvDecisionSource = 'user' | 'rule' | 'jev' | 'fallback'
export type CloudEnvRiskLevel = 'low' | 'medium' | 'high'
export type CloudEnvVarShape =
  | 'empty'
  | 'boolean_or_number'
  | 'public_url'
  | 'webhook_url'
  | 'db_uri'
  | 'pem_or_cert'
  | 'high_entropy_token'
  | 'plain_string'

/**
 * Renderer-safe metadata for a single `.env` variable in the Cloud Environment review modal.
 * Plaintext secret values never cross into the renderer process.
 */
export type CloudEnvReviewItem = {
  targetFile: string
  varName: string
  shape: CloudEnvVarShape
  defaultPlacement: CloudEnvPlacement
  decisionSource: CloudEnvDecisionSource
  risk: CloudEnvRiskLevel
  recommendOmit: boolean
  needsReview: boolean
  allowedHosts: string[]
  reason: string
  isNew: boolean
  shapeChanged: boolean
  valueChanged: boolean
  hasCloudValue: boolean
  proxyPlaceholder: string | null
  confidence: number | null
}

export type CloudEnvReviewDraft = {
  projectKey: string
  environmentId: string | null
  environmentName: string
  environmentVersion: number | null
  degraded: boolean
  jevCalls: number
  classifiedCount: number
  reusedCount: number
  scanWarnings: string[]
  items: CloudEnvReviewItem[]
}

export type CloudEnvSaveItem = {
  targetFile: string
  varName: string
  placement: CloudEnvPlacement
  decisionSource: CloudEnvDecisionSource
  allowedHosts: string[]
  shape: CloudEnvVarShape
  risk: CloudEnvRiskLevel
  recommendOmit: boolean
}

export type CloudEnvSaveRequest = {
  projectPath: string
  environmentName?: string
  vmId?: string
  conversationId?: string
  remoteProjectPath?: string
  items: CloudEnvSaveItem[]
}

export type CloudEnvSaveResult = {
  environmentId: string
  projectKey: string
  environmentName: string
  version: number
  boundVmId: string | null
  syncedToVm: boolean
  counts: {
    total: number
    onMachine: number
    onProxy: number
    omit: number
  }
}

export type CloudEnvBindVmRequest = {
  projectPath: string
  vmId: string
  conversationId?: string
  remoteProjectPath?: string
  environmentName?: string
}

export type CloudEnvBindVmResult = {
  bound: boolean
  environmentId: string | null
  syncedToVm: boolean
}

export type CloudEnvStatusSummary = {
  projectKey: string
  environmentId: string | null
  totalLocalVars: number
  unreviewedCount: number
  changedValueCount: number
  onMachine: number
  onProxy: number
  omit: number
  manifestError?: boolean
}

export const CLOUD_VM_LIST_CHANNEL = 'browser-shell:cloud-vm:list'
export const CLOUD_VM_LIST_MACHINES_CHANNEL = 'browser-shell:cloud-vm:list-machines'
export const CLOUD_VM_CREATE_CHANNEL = 'browser-shell:cloud-vm:create'
export const CLOUD_VM_WAKE_CHANNEL = 'browser-shell:cloud-vm:wake'
export const CLOUD_VM_STOP_CHANNEL = 'browser-shell:cloud-vm:stop'
export const CLOUD_VM_DELETE_CHANNEL = 'browser-shell:cloud-vm:delete'
export const CLOUD_VM_HEALTH_CHANNEL = 'browser-shell:cloud-vm:health'
export const CLOUD_VM_GET_TURN_CHANNEL = 'browser-shell:cloud-vm:get-turn'
export const CLOUD_VM_WEBRTC_OFFER_CHANNEL = 'browser-shell:cloud-vm:webrtc-offer'
export const CLOUD_VM_WEBRTC_ICE_SEND_CHANNEL = 'browser-shell:cloud-vm:webrtc-ice-send'
export const CLOUD_VM_WEBRTC_CLOSE_CHANNEL = 'browser-shell:cloud-vm:webrtc-close'
export const CLOUD_VM_LAUNCH_RADIUS_CHANNEL = 'browser-shell:cloud-vm:launch-radius'
export const CLOUD_VM_GET_SESSION_CHANNEL = 'browser-shell:cloud-vm:get-session'
export const CLOUD_VM_ATTACH_CONVERSATION_CHANNEL = 'browser-shell:cloud-vm:attach-conversation'
export const CLOUD_VM_DETACH_CONVERSATION_CHANNEL = 'browser-shell:cloud-vm:detach-conversation'
export const CLOUD_VM_GET_MACHINE_CHANNEL = 'browser-shell:cloud-vm:get-machine'
export const CLOUD_VM_SET_INITIAL_MACHINE_CHANNEL = 'browser-shell:cloud-vm:set-initial-machine'
export const CLOUD_VM_SET_KEYBOARD_CAPTURE_CHANNEL = 'browser-shell:cloud-vm:set-keyboard-capture'
export const CLOUD_ENV_GET_STATUS_CHANNEL = 'browser-shell:cloud-env:get-status'
export const CLOUD_ENV_PREPARE_REVIEW_CHANNEL = 'browser-shell:cloud-env:prepare-review'
export const CLOUD_ENV_SAVE_REVIEW_CHANNEL = 'browser-shell:cloud-env:save-review'
export const CLOUD_ENV_BIND_VM_CHANNEL = 'browser-shell:cloud-env:bind-vm'

export const CLOUD_VM_SESSION_CHANGED_EVENT = 'browser-shell:cloud-vm:session-changed'
export const CLOUD_VM_MACHINE_CHANGED_EVENT = 'browser-shell:cloud-vm:machine-changed'
export const CLOUD_VM_WEBRTC_ICE_EVENT = 'browser-shell:cloud-vm:webrtc-ice'
