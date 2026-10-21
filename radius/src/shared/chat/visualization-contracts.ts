import type { VisualizationIdentity, VisualizationSnapshot, VisualizationWidgetState } from '@inspector/chat-core/visualization'

export const CHAT_VISUALIZATION_SCHEME = 'radius-visualization'

export const CHAT_VISUALIZATION_LOAD = 'browser-shell:chat-visualization:load'
export const CHAT_VISUALIZATION_SAVE_STATE = 'browser-shell:chat-visualization:save-state'
export const CHAT_VISUALIZATION_PREPARE_FRAME = 'browser-shell:chat-visualization:prepare-frame'
export const CHAT_VISUALIZATION_RELEASE_FRAME = 'browser-shell:chat-visualization:release-frame'

export interface VisualizationStateRequest {
  conversationId: string
  artifactId: string
  widgetState?: VisualizationWidgetState
  designState?: Record<string, unknown>
}
export interface ChatVisualizationApi {
  load: (request: VisualizationIdentity) => Promise<VisualizationSnapshot>
  saveState: (request: VisualizationStateRequest) => Promise<void>
  prepareFrame: (request: { conversationId: string; artifactId: string; document: string }) => Promise<string>
  releaseFrame: (request: { conversationId: string; url: string }) => Promise<void>
}
