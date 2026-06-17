export const SOL_CORE_API_REQUEST_CHANNEL = 'sol-api:request'
export const SOL_CORE_API_RESPONSE_CHANNEL = 'sol-api:response'
export const SOL_CORE_API_SUBSCRIBE_CHANNEL = 'sol-api:subscribe'
export const SOL_CORE_API_UNSUBSCRIBE_CHANNEL = 'sol-api:unsubscribe'
export const SOL_CORE_API_EVENT_CHANNEL = 'sol-api:event'

export const SOL_CORE_API_PAGE_CHANNELS = [
  SOL_CORE_API_REQUEST_CHANNEL,
  SOL_CORE_API_SUBSCRIBE_CHANNEL,
  SOL_CORE_API_UNSUBSCRIBE_CHANNEL,
] as const

export const SOL_CORE_API_HOST_CHANNELS = [
  SOL_CORE_API_RESPONSE_CHANNEL,
  SOL_CORE_API_EVENT_CHANNEL,
] as const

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
