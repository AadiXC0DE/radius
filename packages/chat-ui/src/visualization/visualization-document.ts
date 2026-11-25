import { VISUALIZATION_CSP, type VisualizationSnapshot } from '@inspector/chat-core/visualization'
export { VISUALIZATION_CSP } from '@inspector/chat-core/visualization'

export interface VisualizationRuntimeAssets { css: string; kit: string; bridge: string; calendar: string; lucide: string; floatingCore: string; floatingDom: string }
const script = (value: string) => `<script>${value.replace(/<\/script/gi, '<\\/script')}</script>`

export function buildVisualizationDocument(snapshot: VisualizationSnapshot, assets: VisualizationRuntimeAssets, theme: 'light' | 'dark', interactionDurationMs = 80, background?: string): string {
  const initial = JSON.stringify({ widgetState: snapshot.widgetState, designState: snapshot.designState, theme, background }).replace(/</g, '\\u003c')
  const kit = assets.kit
    .replace(/<script\b[^>]*\bsrc="[^"]+"[^>]*><\/script>/g, '')
    .replace('<!--__INLINE_VISUALIZATION_FRAGMENT__-->', () => snapshot.html)
  return `<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="${VISUALIZATION_CSP}">
<style>${assets.css.replace(/<\/style/gi, '<\\/style')}
:root { --radius-interaction-duration: ${Number.isFinite(interactionDurationMs) ? interactionDurationMs : 80}ms; --font-text-md-size:14px; color-scheme:${theme}; }
html,body{margin:0;padding:0;min-height:0}body{display:flow-root;overflow-wrap:anywhere}html{background:transparent!important}
.radius-annotating *{cursor:crosshair!important}.radius-annotating *:hover{outline:1px dashed var(--foreground)}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
</style></head><body><script type="application/json" id="radius-visualization-initial">${initial}</script>
${script(assets.bridge)}${script(assets.floatingCore)}${script(assets.floatingDom)}${script(assets.lucide)}${script(assets.calendar)}
${kit}</body></html>`
}
