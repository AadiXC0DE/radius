export const SOL_CORE_API_REQUEST_CHANNEL = 'sol-api:request'
export const SOL_CORE_API_RESPONSE_CHANNEL = 'sol-api:response'
export const SOL_CORE_API_SUBSCRIBE_CHANNEL = 'sol-api:subscribe'
export const SOL_CORE_API_UNSUBSCRIBE_CHANNEL = 'sol-api:unsubscribe'
export const SOL_CORE_API_EVENT_CHANNEL = 'sol-api:event'
export const SOL_CORE_API_READY_REQUEST_CHANNEL = 'sol-api:ready-request'
export const SOL_CORE_API_READY_CHANNEL = 'sol-api:ready'

export interface SolCoreApiRequest {
  requestId: string
  path: string
  args?: unknown[]
}

export interface SolCoreApiResponse {
  requestId: string
  success: boolean
  result?: unknown
  error?: string
  errorCode?: string
  errorDetails?: unknown
}

export interface SolCoreApiSubscriptionRequest {
  subscriptionId: string
  path: string
  args?: unknown[]
}

export interface SolCoreApiUnsubscribeRequest {
  subscriptionId: string
}

export interface SolCoreApiEvent {
  subscriptionId: string
  payload?: unknown
}
