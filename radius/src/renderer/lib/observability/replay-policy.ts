export const privateReplayOptions = {
  maskAllText: true, maskAllInputs: true, blockAllMedia: true,
  maskAttributes: ['title', 'alt', 'aria-label', 'placeholder'],
  block: ['pre', 'code', 'textarea', '[contenteditable]', '[data-sentry-block]', '[data-message-id]', 'iframe', 'a[href]', '.xterm', 'canvas'],
  networkDetailAllowUrls: [],
  networkCaptureBodies: false,
  // Only rrweb's masked DOM recording. Console, navigation and network
  // breadcrumbs can contain private URLs and CLI output.
  beforeAddRecordingEvent: () => null,
}
