import * as React from 'react'
import type { VisualizationHost } from '@inspector/chat-core/visualization'
import { RADIUS_INTERACTION_DURATION_MS } from '@shared/ui-motion'

export function useVisualizationHost(conversationId: string | undefined, sendFollowUp: ((prompt: string) => void | Promise<unknown>) | undefined,
  openLink: (href: string) => boolean): VisualizationHost | undefined {
  return React.useMemo(() => conversationId ? {
    conversationId,
    interactionDurationMs: RADIUS_INTERACTION_DURATION_MS,
    viewportSelector: '[data-browser-shell-chat-presentation]',
    load: async (sourceId, reference) => {
      if (!window.browserShell?.visualizations) throw new Error('Visualization support requires the updated Radius host. Restart Radius after building.')
      return window.browserShell.visualizations.load({ conversationId, sourceId, path: reference.path })
    },
    saveWidgetState: (artifactId, widgetState) => window.browserShell.visualizations.saveState({ conversationId, artifactId, widgetState }),
    saveDesignState: (artifactId, designState) => window.browserShell.visualizations.saveState({ conversationId, artifactId, designState }),
    prepareFrame: (artifactId, document) => window.browserShell.visualizations.prepareFrame({ conversationId, artifactId, document }),
    releaseFrame: url => window.browserShell.visualizations.releaseFrame({ conversationId, url }),
    openExternal: href => { if (!openLink(href)) throw new Error('This chat surface cannot open the link.') },
    sendFollowUp: async prompt => {
      if (!sendFollowUp) throw new Error('Follow-ups are unavailable in this chat surface.')
      return sendFollowUp(prompt)
    },
  } : undefined, [conversationId, sendFollowUp, openLink])
}
