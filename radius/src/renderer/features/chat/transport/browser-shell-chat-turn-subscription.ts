export type BrowserShellChatTurnSubscription = {
  release(): void
}

/**
 * Acquire one exact main-process attachment for a visible chat surface.
 * Cleanup is race-safe when React disposes the surface before the async IPC
 * acknowledgement arrives: the granted attachment is released as soon as its
 * opaque id becomes available.
 */
export function subscribeBrowserShellChatTurn(
  turnId: string,
  conversationId: string,
): BrowserShellChatTurnSubscription {
  let subscriptionId: string | null = null
  let disposed = false

  void window.browserShell.chatTurnSubscribe({ turnId, conversationId })
    .then((response) => {
      if (!response?.ok || response.active === false || !response.subscriptionId) return
      subscriptionId = response.subscriptionId
      if (disposed) {
        window.browserShell.chatTurnUnsubscribe({ turnId, conversationId, subscriptionId })
        subscriptionId = null
      }
    })
    .catch(() => undefined)

  return {
    release() {
      disposed = true
      if (!subscriptionId) return
      window.browserShell.chatTurnUnsubscribe({ turnId, conversationId, subscriptionId })
      subscriptionId = null
    },
  }
}
