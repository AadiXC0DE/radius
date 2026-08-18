export const RADIUS_CORE_API_REQUEST_CHANNEL = 'radius-api:request'
export const RADIUS_CORE_API_RESPONSE_CHANNEL = 'radius-api:response'
export const RADIUS_CORE_API_SUBSCRIBE_CHANNEL = 'radius-api:subscribe'
export const RADIUS_CORE_API_UNSUBSCRIBE_CHANNEL = 'radius-api:unsubscribe'
export const RADIUS_CORE_API_EVENT_CHANNEL = 'radius-api:event'
export const RADIUS_CORE_API_READY_REQUEST_CHANNEL = 'radius-api:ready-request'
export const RADIUS_CORE_API_READY_CHANNEL = 'radius-api:ready'

export interface RadiusCoreApiRequest {
  requestId: string
  path: string
  args?: unknown[]
}

export interface RadiusCoreApiResponse {
  requestId: string
  success: boolean
  result?: unknown
  error?: string
  errorCode?: string
  errorDetails?: unknown
}

export interface RadiusCoreApiSubscriptionRequest {
  subscriptionId: string
  path: string
  args?: unknown[]
}

export interface RadiusCoreApiUnsubscribeRequest {
  subscriptionId: string
}

export interface RadiusCoreApiEvent {
  subscriptionId: string
  payload?: unknown
}
