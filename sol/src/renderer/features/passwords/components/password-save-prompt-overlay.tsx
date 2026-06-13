import * as React from 'react'
import { KeyRound } from 'lucide-react'

import {
  BROWSER_PASSWORD_SAVE_REQUEST_EVENT,
  type BrowserPasswordSavePromptRequest,
  type PasswordSaveDecision,
} from '@renderer/features/tabs/runtime/tab-manager.ts'
import type {
  PasswordSavePromptDecision,
  PasswordSavePromptRect,
} from '@shared/password-save-prompt/contracts'

function hostFromOrigin(origin: string): string {
  try {
    const url = new URL(origin)
    return url.host || origin
  } catch {
    return origin
  }
}

function resolveOverlayRect(host: HTMLElement | null): PasswordSavePromptRect {
  const frame = host?.closest('.browser-frame') as HTMLElement | null
  const rect = (frame ?? document.documentElement).getBoundingClientRect()
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  }
}

function resolveAppearance(): 'light' | 'dark' {
  const root = document.documentElement
  if (root.classList.contains('dark') || root.dataset.theme === 'dark') {
    return 'dark'
  }
  return 'light'
}

function promptDecisionFromNative(decision: PasswordSavePromptDecision): PasswordSaveDecision {
  if (decision === 'save' || decision === 'never') return decision
  return 'decline'
}

export function PasswordSavePromptOverlay() {
  const [prompt, setPrompt] = React.useState<BrowserPasswordSavePromptRequest | null>(null)
  const hostRef = React.useRef<HTMLDivElement | null>(null)
  const promptRef = React.useRef<BrowserPasswordSavePromptRequest | null>(null)
  const nativeAvailableRef = React.useRef<boolean | null>(null)
  const nativePromptIdRef = React.useRef<string | null>(null)

  const settle = React.useCallback((decision: PasswordSaveDecision) => {
    const current = promptRef.current
    if (!current) return
    if (nativePromptIdRef.current) {
      void window.browserShell?.passwordSavePrompt?.hide({
        promptId: nativePromptIdRef.current,
      })
      nativePromptIdRef.current = null
    }
    promptRef.current = null
    setPrompt(null)
    current.resolve(decision)
  }, [])

  const isNativeAvailable = React.useCallback(async () => {
    if (nativeAvailableRef.current !== null) return nativeAvailableRef.current
    try {
      nativeAvailableRef.current =
        await window.browserShell?.passwordSavePrompt?.isNativeAvailable?.() === true
    } catch {
      nativeAvailableRef.current = false
    }
    return nativeAvailableRef.current
  }, [])

  const showNativeOrFallback = React.useCallback(async (
    request: BrowserPasswordSavePromptRequest,
  ) => {
    const passwordSavePrompt = window.browserShell?.passwordSavePrompt
    if (!passwordSavePrompt || !(await isNativeAvailable())) {
      if (promptRef.current?.id === request.id) setPrompt(request)
      return
    }

    nativePromptIdRef.current = request.id
    const nativeDecision = await passwordSavePrompt.show({
      promptId: request.id,
      origin: request.origin,
      host: hostFromOrigin(request.origin),
      username: request.username,
      isUpdate: request.isUpdate,
      overlayRect: resolveOverlayRect(hostRef.current),
      appearance: resolveAppearance(),
    }).catch((): PasswordSavePromptDecision => 'dismiss')

    if (promptRef.current?.id !== request.id) return
    nativePromptIdRef.current = null
    promptRef.current = null
    setPrompt(null)
    request.resolve(promptDecisionFromNative(nativeDecision))
  }, [isNativeAvailable])

  React.useEffect(() => {
    const handleRequest = (event: Event) => {
      const detail = (event as CustomEvent<BrowserPasswordSavePromptRequest>).detail
      if (!detail?.webContents || typeof detail.resolve !== 'function') return
      promptRef.current?.resolve('decline')
      if (nativePromptIdRef.current) {
        void window.browserShell?.passwordSavePrompt?.hide({
          promptId: nativePromptIdRef.current,
        })
        nativePromptIdRef.current = null
      }
      promptRef.current = detail
      setPrompt(null)
      void showNativeOrFallback(detail)
    }

    window.addEventListener(BROWSER_PASSWORD_SAVE_REQUEST_EVENT, handleRequest)
    return () => {
      window.removeEventListener(BROWSER_PASSWORD_SAVE_REQUEST_EVENT, handleRequest)
      if (nativePromptIdRef.current) {
        void window.browserShell?.passwordSavePrompt?.hide({
          promptId: nativePromptIdRef.current,
        })
        nativePromptIdRef.current = null
      }
      promptRef.current?.resolve('decline')
      promptRef.current = null
    }
  }, [showNativeOrFallback])

  React.useEffect(() => {
    if (!prompt) return

    const handleDestroyed = () => {
      if (promptRef.current?.id !== prompt.id) return
      if (nativePromptIdRef.current) {
        void window.browserShell?.passwordSavePrompt?.hide({
          promptId: nativePromptIdRef.current,
        })
        nativePromptIdRef.current = null
      }
      promptRef.current.resolve('decline')
      promptRef.current = null
      setPrompt(null)
    }

    prompt.webContents.addEventListener('destroyed', handleDestroyed)
    return () => {
      prompt.webContents.removeEventListener('destroyed', handleDestroyed)
    }
  }, [prompt])

  React.useEffect(() => {
    if (!prompt) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        settle('decline')
        return
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        settle('save')
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [prompt, settle])

  if (!prompt) {
    return <div ref={hostRef} className="password-save-prompt-native-host" aria-hidden="true" />
  }

  const title = prompt.isUpdate ? 'Update this password?' : 'Save this password?'
  const host = hostFromOrigin(prompt.origin)

  return (
    <>
      <div ref={hostRef} className="password-save-prompt-native-host" aria-hidden="true" />
      <div
        className="password-save-prompt-backdrop"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) settle('decline')
        }}
      >
        <section
          className="password-save-prompt"
          role="dialog"
          aria-modal="true"
          aria-labelledby="password-save-prompt-title"
          aria-describedby="password-save-prompt-description"
        >
          <div className="password-save-prompt__icon" aria-hidden="true">
            <KeyRound size={16} strokeWidth={2.2} />
          </div>
          <div className="password-save-prompt__copy">
            <h2 id="password-save-prompt-title">{title}</h2>
            <p id="password-save-prompt-description">
              That way, it'll be auto-filled next time
            </p>
            <p className="password-save-prompt__origin">{host}</p>
          </div>
          <div className="password-save-prompt__actions">
            <button
              className="password-save-prompt__button password-save-prompt__button--secondary"
              type="button"
              onClick={() => settle('never')}
            >
              Never on this site
            </button>
            <button
              className="password-save-prompt__button password-save-prompt__button--secondary"
              type="button"
              onClick={() => settle('decline')}
            >
              No
            </button>
            <button
              className="password-save-prompt__button password-save-prompt__button--primary"
              type="button"
              onClick={() => settle('save')}
            >
              Save
            </button>
          </div>
        </section>
      </div>
    </>
  )
}
