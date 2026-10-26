/// <reference types="vite/client" />
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { useRef } from 'react'
import type { ChatMessage } from '@inspector/contracts'
import { ChatScrollableTranscript } from '../../../../packages/chat-ui/src/shells/ChatScrollableTranscript'
import { buildUserMessageEntries, type UserMessageEntry } from '../../../src/renderer/features/chat/components/chat-surface.helpers'
import { positionFirstMessageEntrance } from '../../../src/renderer/internal-pages/chat/first-message-entrance'
import { startComposerMotion } from '../../../src/renderer/internal-pages/chat/start-composer-motion'
import { useInputFrameHeightVar } from '../../../src/renderer/features/chat/host/hooks/use-input-frame-height-var'
import '../../../src/renderer/shared/styles/browser-shell.css'

const root = createRoot(document.getElementById('root')!)
const nextFrame = () => new Promise(requestAnimationFrame)
const rowSelector = '[data-chat-turn-group]'
const bubbleSelector = '[data-test-user-message]'
const messageFrame = () => document.querySelector<HTMLElement>(bubbleSelector)!.parentElement!

function ComposerFixture({ stage }: { stage: number }) {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const inputFrameRef = useRef<HTMLDivElement>(null)
  useInputFrameHeightVar({ surfaceRef, inputFrameRef, isFullscreen: true })
  return (
    <div ref={surfaceRef} className={`internal-chat-surface${stage === 0 ? ' internal-chat-surface--start' : ''}`}
      data-browser-shell-chat-presentation="fullscreen"
      style={{ position: 'relative', height: innerHeight, width: 640 }}>
      {stage < 4 && <div className={stage === 0 ? 'internal-chat-start-screen internal-chat-start-screen--settled' : 'internal-chat-start-screen internal-chat-start-screen--exiting'}>
        <div className="internal-chat-start-logo" />
      </div>}
      <div ref={inputFrameRef} data-chat-input-frame style={{ position: 'absolute', bottom: 0, width: 640 }}>
        <div data-chat-input-drop-zone>
          <div data-chat-input-shell style={{ height: stage < 2 ? 139 : 116.5 }} />
          {stage === 0 && <div style={{ height: 40 }}>Work in a project</div>}
          {stage === 3 && <div style={{ height: 60 }}>Attached context</div>}
        </div>
      </div>
    </div>
  )
}

async function runComposerMotion(compensate: boolean) {
  const renderStage = (stage: number) => flushSync(() => root.render(<ComposerFixture stage={stage} />))
  const settleResize = async () => { await nextFrame(); await nextFrame() }
  renderStage(0)
  await settleResize()
  const frame = document.querySelector<HTMLElement>('[data-chat-input-frame]')!
  const logo = document.querySelector<HTMLElement>('.internal-chat-start-logo')!
  const sourceTop = frame.getBoundingClientRect().top
  const logoTop = logo.getBoundingClientRect().top
  // Match inputShellRef in the real surface: it is the inner drop zone.
  const input = frame.querySelector<HTMLElement>('[data-chat-input-drop-zone]')!
  const stop = compensate ? startComposerMotion(input) : () => {}
  const bottomTransition = getComputedStyle(frame).transition
  const animation = frame.getAnimations().find(item => item.id === 'internal-chat-start-composer')
  const motionTiming = animation?.effect?.getTiming()
  animation?.pause()
  if (animation) animation.currentTime = 0
  renderStage(1)
  logo.getAnimations().forEach(item => { item.pause(); item.currentTime = 0 })
  await settleResize()
  const afterProjectRemoval = frame.getBoundingClientRect().top
  renderStage(2)
  await settleResize()
  const afterDraftClear = frame.getBoundingClientRect().top
  const logoAfterClear = logo.getBoundingClientRect().top
  if (animation) animation.currentTime = 100
  const beforeResize = frame.getBoundingClientRect().top
  renderStage(3)
  await settleResize()
  const afterResize = frame.getBoundingClientRect().top
  animation?.finish()
  const beforeCleanup = frame.getBoundingClientRect().top
  stop()
  const afterCleanup = frame.getBoundingClientRect().top
  const released = frame.style.transition === '' && logo.style.top === ''
  renderStage(4)
  return { sourceTop, logoTop, afterProjectRemoval, afterDraftClear, logoAfterClear,
    beforeResize, afterResize, beforeCleanup, afterCleanup, released, bottomTransition, motionTiming, animated: !!animation }
}

function render(entries: UserMessageEntry[], submitted: boolean) {
  flushSync(() => root.render(
    <div className="internal-chat-surface" data-browser-shell-chat-presentation="fullscreen"
      style={{ width: 640, height: innerHeight }}>
      <ChatScrollableTranscript
        userMessageEntries={entries}
        agentRunEntries={[]}
        isStreaming={entries.length > 0}
        isAwaitingAgentEvent={entries.length > 0}
        sessionLifecycle={submitted ? { phase: 'submitted', activeTurnIndex: 0 } : undefined}
        renderUserMessage={(entry) => <div data-test-user-message style={{ padding: 12 }}>{entry.text}</div>}
        renderAgentItem={() => null}
        visualStyle="inline-start"
        stickyUserMessage={false}
        containOffscreenTurnGroups={false}
        virtualizeTurnGroups={{}}
        suppressEmptyState
      />
    </div>,
  ))
}

function styles() {
  const row = document.querySelector<HTMLElement>(rowSelector)!
  const bubble = messageFrame()
  const rect = bubble.getBoundingClientRect()
  const transform = new DOMMatrix(getComputedStyle(bubble).transform)
  const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
  const response = row.querySelector<HTMLElement>('[data-chat-agent-response]')!
  return {
    responseVisibility: getComputedStyle(response).visibility,
    responseOpacity: Number(getComputedStyle(response).opacity),
    responseDisplay: getComputedStyle(response).display,
    responseHeight: response.getBoundingClientRect().height,
    responseChildVisibility: response.firstElementChild ? getComputedStyle(response.firstElementChild).visibility : null,
    responseText: response.textContent,
    opacity: Number(getComputedStyle(row).opacity) * Number(getComputedStyle(bubble).opacity),
    transforms: [getComputedStyle(row).transform, getComputedStyle(bubble).transform],
    top: rect.top,
    translationY: transform.m42,
    scale: [transform.a, transform.d],
    visibleAcrossPage: bubble.contains(hit),
  }
}

// Real transcript, message projection, and CSS. Pause at explicit animation
// times so a fast CPU cannot skip the frame where a second fade would start.
Object.assign(window, {
  runComposerMotion,
  runFirstSubmitMotion: async (confirmAt: number) => {
    document.documentElement.removeAttribute('data-internal-chat-start-transition')
    render([], false)
    await nextFrame()
    const pending: UserMessageEntry = {
      key: 'client-first', text: 'First message', messageIndex: 0, turnIndex: 0,
      contentAsHTML: false, imageAttachments: [],
    }
    document.documentElement.setAttribute('data-internal-chat-start-transition', 'true')
    render([pending], true)
    const row = document.querySelector(rowSelector)!
    const bubble = messageFrame()
    const sourceTop = innerHeight * 0.55
    positionFirstMessageEntrance(bubble, sourceTop)
    const responseFrame = row.querySelector<HTMLElement>('[data-chat-agent-response]')!
    // Thinking has its own infinite shimmer; only seek the two entrance effects.
    const entranceAnimations = () => [...bubble.getAnimations(), ...responseFrame.getAnimations()]
    const animations = entranceAnimations()
    const timings = bubble.getAnimations().map((animation) => ({
      duration: animation.effect!.getTiming().duration,
      delay: animation.effect!.getTiming().delay,
      easing: getComputedStyle(bubble).animationTimingFunction,
    }))
    const milliseconds = (token: string) => Number.parseFloat(token) * (token.trim().endsWith('ms') ? 1 : 1000)
    const duration = milliseconds(getComputedStyle(bubble).getPropertyValue('--internal-chat-start-motion-duration'))
    const fadeDuration = milliseconds(getComputedStyle(bubble).getPropertyValue('--interaction-duration'))
    const responseTimings = responseFrame.getAnimations().map(animation => animation.effect!.getTiming())
    for (const animation of animations) animation.pause()
    const path = []
    for (const time of [0, duration / 4, duration / 2, duration * 3 / 4, duration - 1, duration,
      duration + fadeDuration / 4, duration + fadeDuration / 2, duration + fadeDuration]) {
      for (const animation of animations) animation.currentTime = time
      path.push({ time, ...styles() })
    }
    for (const animation of animations) animation.currentTime = confirmAt
    const before = styles()
    const confirmed: ChatMessage = {
      id: 'server-first', role: 'user', parts: [{ type: 'text', text: pending.text }],
      metadata: { clientMessageId: pending.key },
    }
    render(buildUserMessageEntries([confirmed]), true)
    const sameRow = row === document.querySelector(rowSelector)
    const sameBubble = bubble === messageFrame()
    const afterConfirmation = styles()
    document.documentElement.removeAttribute('data-internal-chat-start-transition')
    render(buildUserMessageEntries([confirmed]), false)
    const afterCleanup = styles()
    const afterAnimations = entranceAnimations()
    // An animation past its end time can leave getAnimations(); no new
    // animation may replace it when acceptance or cleanup commits.
    const sameAnimations = afterAnimations.every((animation) => animations.includes(animation))
    for (const animation of afterAnimations) animation.finish()
    await nextFrame()
    const settled = styles()
    // A later host render must not replay the entrance either.
    render(buildUserMessageEntries([confirmed]), false)
    await nextFrame()
    const final = styles()
    render([...buildUserMessageEntries([confirmed]), {
      ...pending, key: 'client-second', text: 'Second message', messageIndex: 1, turnIndex: 1,
    }], false)
    const historicalRowClips = getComputedStyle(
      document.querySelector<HTMLElement>('[data-chat-virtual-row]')!,
    ).overflow === 'clip'
    const result = {
      confirmAt, height: innerHeight, sourceTop, path,
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      duration, fadeDuration, timings, responseTimings, sameRow, sameBubble, sameAnimations, historicalRowClips,
      before, afterConfirmation, afterCleanup, settled, final,
    }
    document.documentElement.removeAttribute('data-internal-chat-start-transition')
    return result
  },
})
