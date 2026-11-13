export const privateReplayOptions = {
  maskAllText: true, maskAllInputs: true, blockAllMedia: true,
  maskAttributes: ['title', 'alt', 'aria-label', 'placeholder', 'data-project-git-diff-file-path', 'data-project-git-diff-file-key', 'data-project-git-diff-conversation-id', 'data-project-git-diff-turn-id'],
  block: ['.browser-shell-diff-panel', '[data-project-git-diff-file-path]', '[data-project-git-diff-file-tree]', 'pre', 'code', 'textarea', '[contenteditable]', '[data-sentry-block]', '[data-message-id]', 'iframe', 'a[href]', '.xterm', 'canvas'],
  networkDetailAllowUrls: [],
  networkCaptureBodies: false,
  // Only rrweb's masked DOM recording. Console, navigation and network
  // breadcrumbs can contain private URLs and CLI output.
  beforeAddRecordingEvent: () => null,
}
