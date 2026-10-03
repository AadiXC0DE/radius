import React from 'react'
import { ErrorBoundary } from '@sentry/react'

import './SentryErrorBoundary.css'

type Props = {
  boundaryName: string
  children: React.ReactNode
}

// Thin wrapper around `@sentry/react`'s `ErrorBoundary` that tags each
// boundary with its name (so the renderer-entrypoints guard test can keep
// asserting boundary coverage by readable identifier) and renders the same
// fallback markup across every Radius renderer entrypoint.
//
// The `@sentry/react` SDK is initialized in `sentry-runtime.ts` via
// `reactInit`, so this component picks up the existing instrumentation
// automatically; we don't import `Sentry` directly here to keep the SDK
// boundary tight.
function Fallback({ resetError }: { resetError: () => void }): React.ReactElement {
  React.useEffect(() => {
    const hot = import.meta.hot
    if (!hot) return

    const recoverAfterUpdate = () => {
      window.setTimeout(resetError, 0)
    }
    hot.on('vite:afterUpdate', recoverAfterUpdate)
    return () => hot.off('vite:afterUpdate', recoverAfterUpdate)
  }, [resetError])

  return (
    <main className="radius-error-boundary" role="alert">
      <section className="radius-error-boundary__panel">
        <h1>Something went wrong</h1>
        <p>Reload this page to try again.</p>
      </section>
    </main>
  )
}

export function SentryErrorBoundary({ boundaryName, children }: Props): React.ReactElement {
  return (
    <ErrorBoundary
      fallback={Fallback}
      beforeCapture={(scope, error, componentStack) => {
        scope.setTag('component', 'react')
        scope.setTag('boundary', boundaryName)
        // Preserve frames in the local terminal even when Sentry is disabled
        // or Electron's console-message event only forwards formatted strings.
        console.error(
          `[browser-shell] renderer boundary failed: ${boundaryName}`,
          error instanceof Error ? error.stack ?? error.message : String(error),
          componentStack,
        )
      }}
    >
      {children}
    </ErrorBoundary>
  )
}
