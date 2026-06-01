import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import { createRoot } from 'react-dom/client'
import App from '@renderer/app/App'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

initSentryRenderer()

const appElement = document.getElementById('app')
if (!appElement) {
  throw new Error('Missing #app root for host renderer')
}

createRoot(appElement).render(
  <SentryErrorBoundary boundaryName="host-renderer">
    <App />
  </SentryErrorBoundary>,
)
