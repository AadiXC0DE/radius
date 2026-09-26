import * as React from 'react'
import { KeyRound } from 'lucide-react'
import { useTabsFrameActions } from '@renderer/features/tabs/context/tabs-context'

import {
  BROWSER_PASSWORD_SAVE_REQUEST_EVENT,
  type BrowserPasswordSavePromptRequest,
  type PasswordSaveDecision,
} from '@renderer/features/passwords/password-save-prompt-request'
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

function ReturnArrowIcon() {
  return (
    <svg
      aria-hidden="true"
      className="password-save-prompt__return-icon"
      focusable="false"
      viewBox="0 0 63 66"
    >
      <path
        d="M54.5 41L54.5 43.5L54.5 43.5L54.5 41ZM4.23223 39.2322C3.25592 40.2085 3.25592 41.7914 4.23223 42.7678L20.1421 58.6777C21.1184 59.654 22.7013 59.654 23.6777 58.6777C24.654 57.7013 24.654 56.1184 23.6777 55.1421L9.53553 41L23.6777 26.8579C24.654 25.8815 24.654 24.2986 23.6777 23.3223C22.7014 22.346 21.1184 22.346 20.1421 23.3223L4.23223 39.2322ZM33.5 9C32.1193 9 31 10.1193 31 11.5C31 12.8807 32.1193 14 33.5 14L33.5 11.5L33.5 9ZM57.5 11.5L57.5 14L57.5 14L57.5 11.5ZM58.5 12.5L56 12.5L56 12.5L58.5 12.5ZM58.5 37L61 37L61 37L58.5 37ZM54.5 41L54.5 38.5L6 38.5L6 41L5.99999 43.5L54.5 43.5L54.5 41ZM33.5 11.5L33.5 14L57.5 14L57.5 11.5L57.5 9.00002L33.5 9L33.5 11.5ZM58.5 12.5L56 12.5L56 37L58.5 37L61 37L61 12.5L58.5 12.5ZM57.5 11.5L57.5 14C56.6716 14 56 13.3284 56 12.5L58.5 12.5L61 12.5C61 10.567 59.433 9.00002 57.5 9.00001L57.5 11.5ZM54.5 41L54.5 43.5C58.0898 43.5 61 40.5898 61 37L58.5 37L56 37C56 37.8284 55.3284 38.5 54.5 38.5V41Z"
        fill="currentColor"
      />
    </svg>
  )
}

export function PasswordSavePromptOverlay() {
  const { getContentViewElement, getWebContentsById, subscribeContentViewChange } = useTabsFrameActions()
  const [prompt, setPrompt] = React.useState<BrowserPasswordSavePromptRequest | null>(null)
  const hostRef = React.useRef<HTMLDivElement | null>(null)
  const promptRef = React.useRef<BrowserPasswordSavePromptRequest | null>(null)
  const nativeAvailableRef = React.useRef<boolean | null>(null)
  const nativePromptIdRef = React.useRef<string | null>(null)
  const removeDestroyedListenerRef = React.useRef<(() => void) | null>(null)

  const isCurrentOwner = React.useCallback((request: BrowserPasswordSavePromptRequest) => {
    const boundId = getContentViewElement()?.getBoundWebContentsId?.()
    return !request.webContents.isDestroyed &&
      boundId === request.webContents.id &&
      getWebContentsById(boundId) === request.webContents
  }, [getContentViewElement, getWebContentsById])

  const settle = React.useCallback((decision: PasswordSaveDecision) => {
    const current = promptRef.current
    if (!current) return
    const nativePromptId = nativePromptIdRef.current
    // Departure is terminal. Decline maps to Electron's OnNoInteraction;
    // it neither saves nor marks the site Never, and focus return cannot reopen it.
    promptRef.current = null
    nativePromptIdRef.current = null
    removeDestroyedListenerRef.current?.()
    removeDestroyedListenerRef.current = null
    setPrompt(null)
    if (nativePromptId) {
      void window.browserShell?.passwordSavePrompt?.hide({
        promptId: nativePromptId,
      }).catch(() => {})
    }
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
    const nativeAvailable = passwordSavePrompt && await isNativeAvailable()
    // Availability can finish after replacement, destruction, departure or unmount.
    if (promptRef.current !== request) return
    if (!isCurrentOwner(request)) {
      settle('decline')
      return
    }
    if (!passwordSavePrompt || !nativeAvailable) {
      setPrompt(request)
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

    if (promptRef.current !== request) return
    nativePromptIdRef.current = null
    settle(isCurrentOwner(request) ? promptDecisionFromNative(nativeDecision) : 'decline')
  }, [isCurrentOwner, isNativeAvailable, settle])

  React.useEffect(() => {
    const handleRequest = (event: Event) => {
      const detail = (event as CustomEvent<BrowserPasswordSavePromptRequest>).detail
      if (!detail?.webContents || typeof detail.resolve !== 'function') return
      // A background tab must not displace the foreground tab's pending prompt.
      if (!isCurrentOwner(detail)) {
        detail.resolve('decline')
        return
      }
      settle('decline')
      promptRef.current = detail
      const handleDestroyed = () => {
        if (promptRef.current === detail) settle('decline')
      }
      detail.webContents.addEventListener('destroyed', handleDestroyed)
      removeDestroyedListenerRef.current = () => {
        detail.webContents.removeEventListener('destroyed', handleDestroyed)
      }
      void showNativeOrFallback(detail)
    }

    const handleOwnerChange = () => {
      const current = promptRef.current
      if (current && !isCurrentOwner(current)) settle('decline')
    }
    // Subscribe directly: a native rebind may reuse the same DOM element.
    const unsubscribeOwner = subscribeContentViewChange(handleOwnerChange)
    // Listen before accepting requests: departure cancels even pending availability,
    // and later focus return cannot revive it. Guest focus is not owner departure.
    const unsubscribeDeparture = window.browserShell?.passwordSavePrompt?.onOwnerDeparture?.(
      () => settle('decline'),
    )
    const handleVisibility = () => {
      if (document.hidden) settle('decline')
    }
    window.addEventListener(BROWSER_PASSWORD_SAVE_REQUEST_EVENT, handleRequest)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.removeEventListener(BROWSER_PASSWORD_SAVE_REQUEST_EVENT, handleRequest)
      unsubscribeDeparture?.()
      document.removeEventListener('visibilitychange', handleVisibility)
      unsubscribeOwner()
      settle('decline')
    }
  }, [isCurrentOwner, settle, showNativeOrFallback, subscribeContentViewChange])

  React.useEffect(() => {
    if (!prompt) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isCurrentOwner(prompt) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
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
  }, [isCurrentOwner, prompt, settle])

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
            <KeyRound size={18} strokeWidth={2.2} />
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
              className="password-save-prompt__button password-save-prompt__button--secondary password-save-prompt__button--wide"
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
              aria-label={prompt.isUpdate ? 'Update' : 'Save'}
              onClick={() => settle('save')}
            >
              <span>{prompt.isUpdate ? 'Update' : 'Save'}</span>
              <ReturnArrowIcon />
            </button>
          </div>
        </section>
      </div>
    </>
  )
}
