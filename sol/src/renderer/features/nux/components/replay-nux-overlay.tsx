import * as React from 'react'
import { ArrowRight } from 'lucide-react'
import { AuthForm } from '@renderer/app/AuthGate'

const NUX_SPLASH_DURATION_MS = 2200

type ReplayNuxPhase = 'splash' | 'intro' | 'auth'

export function ReplayNuxOverlay() {
  const [visible, setVisible] = React.useState(false)
  const [phase, setPhase] = React.useState<ReplayNuxPhase>('splash')
  const [replayKey, setReplayKey] = React.useState(0)

  React.useEffect(() => {
    return window.browserShell.onReplayNux(() => {
      setVisible(true)
      setPhase('splash')
      setReplayKey((key) => key + 1)
    })
  }, [])

  React.useEffect(() => {
    if (!visible || phase !== 'splash') return undefined
    const timeoutId = window.setTimeout(() => {
      setPhase('intro')
    }, NUX_SPLASH_DURATION_MS)
    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [phase, replayKey, visible])

  React.useEffect(() => {
    if (!visible) return undefined
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && phase !== 'auth') {
        setVisible(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [phase, visible])

  if (!visible) return null

  return (
    <section
      className={`nux-replay-overlay nux-replay-overlay--${phase}`}
      aria-label="Sol Browser new user experience"
      data-brand="sol"
    >
      <div className="nux-replay-overlay__backdrop" aria-hidden="true" />
      <div className="nux-replay-overlay__stage nux-replay-overlay__stage--splash">
        <div className="nux-replay-overlay__wordmark" role="img" aria-label="Sol Browser" />
      </div>
      <div className="nux-replay-overlay__stage nux-replay-overlay__stage--intro">
        <h1 className="nux-replay-overlay__headline">A NEW WAY TO WORK</h1>
        <button
          type="button"
          className="nux-replay-overlay__next"
          aria-label="Continue"
          onClick={() => setPhase('auth')}
        >
          <ArrowRight aria-hidden="true" size={24} strokeWidth={2.2} />
        </button>
      </div>
      <div className="nux-replay-overlay__stage nux-replay-overlay__stage--auth">
        <div className="nux-replay-overlay__auth">
          <section className="nux-replay-overlay__auth-form-pane" aria-label="Sol sign in">
            <div className="nux-replay-overlay__auth-form-stack">
              <AuthForm onAuthenticated={() => setVisible(false)} />
            </div>
          </section>
          <aside className="nux-replay-overlay__auth-image-pane" aria-hidden="true">
            <div className="nux-replay-overlay__letter" />
            <div className="nux-replay-overlay__wax-stamp" />
          </aside>
        </div>
      </div>
    </section>
  )
}
