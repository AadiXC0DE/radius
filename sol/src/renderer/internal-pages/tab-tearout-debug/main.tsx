import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import React from 'react'
import { createRoot } from 'react-dom/client'

import '@renderer/shared/styles/browser-shell.css'

import './tab-tearout-debug.css'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import { TabTearOutDebugPage } from './TabTearOutDebugPage'

initSentryRenderer()

document.documentElement.dataset.page = 'tab-tearout-debug'

const appElement = document.getElementById('app')
if (!appElement) {
  throw new Error('Missing #app root for tab tear-out debug page')
}

createRoot(appElement).render(
  <React.StrictMode>
    <SentryErrorBoundary boundaryName="internal-page-tab-tearout-debug">
      <TabTearOutDebugPage />
    </SentryErrorBoundary>
  </React.StrictMode>,
)
