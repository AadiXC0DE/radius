import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import React from 'react'
import { createRoot } from 'react-dom/client'

import NewTab from './NewTab'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

initSentryRenderer()

// Marker so the shared CSS can scope the newtab-only dark-mode fallback
// (system `prefers-color-scheme`) without affecting the chrome window —
// the chrome manages its own `.dark` class via React.
document.documentElement.dataset.page = 'newtab'

const appElement = document.getElementById('app')
if (!appElement) {
  throw new Error('Missing #app root for new tab internal page')
}

createRoot(appElement).render(
  <React.StrictMode>
    <SentryErrorBoundary boundaryName="internal-page-newtab">
      <NewTab />
    </SentryErrorBoundary>
  </React.StrictMode>,
)
