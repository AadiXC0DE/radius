import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import { createRoot } from 'react-dom/client'
import App from '@renderer/app/App'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

function startupDebug(event: string, detail: Record<string, unknown> = {}): void {
  const payload = {
    event,
    source: 'renderer',
    at: new Date().toISOString(),
    performanceNowMs: Math.round(performance.now()),
    href: window.location.href,
    readyState: document.readyState,
    hasBrowserShell: Boolean(window.browserShell),
    ...detail,
  }
  try {
    console.info('[browser-shell:startup]', JSON.stringify(payload))
  } catch {
    console.info('[browser-shell:startup]', event, detail)
  }
}

startupDebug('renderer:module-start')
document.addEventListener('readystatechange', () => {
  startupDebug('renderer:document-readystatechange')
})
window.addEventListener('DOMContentLoaded', () => {
  startupDebug('renderer:dom-content-loaded')
})
window.addEventListener('load', () => {
  startupDebug('renderer:window-load')
})

initSentryRenderer()
startupDebug('renderer:sentry-initialized')

const appElement = document.getElementById('app')
if (!appElement) {
  startupDebug('renderer:missing-app-root')
  throw new Error('Missing #app root for host renderer')
}

startupDebug('renderer:root-create-start', {
  appElementChildCount: appElement.childElementCount,
})
const root = createRoot(appElement)
startupDebug('renderer:root-render-start')
root.render(
  <SentryErrorBoundary boundaryName="host-renderer">
    <App />
  </SentryErrorBoundary>,
)
startupDebug('renderer:root-render-scheduled')
queueMicrotask(() => {
  startupDebug('renderer:microtask-after-root-render')
})
requestAnimationFrame(() => {
  startupDebug('renderer:first-animation-frame', {
    appElementChildCount: appElement.childElementCount,
    bodyChildCount: document.body.childElementCount,
  })
})
