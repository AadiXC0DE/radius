export const WINDOW_CONTROLS_SET_TRAFFIC_LIGHTS_VISIBLE_CHANNEL =
  'browser-shell:window-controls:set-traffic-lights-visible'

export const WINDOW_CONTROLS_SET_CONTENTVIEW_HTML_FULLSCREEN_CHANNEL =
  'browser-shell:window-controls:set-contentview-html-fullscreen'

export interface BrowserShellContentViewHtmlFullscreenRequest {
  webContentsId: number
  fullscreen: boolean
}
