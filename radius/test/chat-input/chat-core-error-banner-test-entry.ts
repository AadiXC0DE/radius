import classifierModule from '../../../packages/chat-core/src/chat-error-classifier.ts'
import retryModule from '../../../packages/chat-core/src/chat-retry-manager.ts'

export type {
  ChatErrorCategory,
  ClassifiedChatError,
} from '../../../packages/chat-core/src/chat-error-classifier.ts'

export const classifyChatError = classifierModule.classifyChatError
export const getRetryDelay = retryModule.getRetryDelay
export const retryOnReconnect = retryModule.retryOnReconnect
export const scheduleRetry = retryModule.scheduleRetry
