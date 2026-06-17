export const NUX_REPLAY_EVENT = 'browser-shell:nux:replay'

export type BrowserShellNuxReplaySource = 'dev-menu'

export interface BrowserShellNuxReplayEvent {
  source: BrowserShellNuxReplaySource
  replayedAt: number
}
