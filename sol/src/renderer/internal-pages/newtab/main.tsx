import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'
import React from 'react'
import { createRoot } from 'react-dom/client'

import NewTab from './NewTab'

initSentryRenderer()

// Scope the shared CSS newtab-only dark-mode fallback without affecting the
// browser chrome, which manages its own `.dark` class through React.
document.documentElement.dataset.page = 'newtab'

const appElement = document.getElementById('app')
if (!appElement) throw new Error('Missing #app root for new tab internal page')

createRoot(appElement).render(
  <React.StrictMode>
    <SentryErrorBoundary boundaryName="internal-page-newtab">
      <NewTab />
    </SentryErrorBoundary>
  </React.StrictMode>,
)
