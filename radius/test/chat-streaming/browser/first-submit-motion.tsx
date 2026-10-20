/// <reference types="vite/client" />
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { ChatMessage } from '@inspector/contracts'
import { ChatScrollableTranscript } from '../../../../packages/chat-ui/src/shells/ChatScrollableTranscript'
import { buildUserMessageEntries, type UserMessageEntry } from '../../../src/renderer/features/chat/components/chat-surface.helpers'
import { positionFirstMessageEntrance } from '../../../src/renderer/internal-pages/chat/first-message-entrance'
import '../../../src/renderer/shared/styles/browser-shell.css'

const root = createRoot(document.getElementById('root')!)
const nextFrame = () => new Promise(requestAnimationFrame)
const rowSelector = '[data-chat-turn-group]'
const bubbleSelector = '[data-test-user-message]'
const messageFrame = () => document.querySelector<HTMLElement>(bubbleSelector)!.parentElement!

function render(entries: UserMessageEntry[], submitted: boolean) {
  flushSync(() => root.render(
    <div className="internal-chat-surface" data-browser-shell-chat-presentation="fullscreen"
      style={{ width: 640, height: innerHeight }}>
      <ChatScrollableTranscript
        userMessageEntries={entries}
        agentRunEntries={[]}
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
  return {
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
    const animations = row.getAnimations({ subtree: true })
    const timings = animations.map((animation) => ({
      duration: animation.effect!.getTiming().duration,
      delay: animation.effect!.getTiming().delay,
      easing: getComputedStyle(bubble).animationTimingFunction,
    }))
    for (const animation of animations) animation.pause()
    const path = []
    for (const time of [0, 81.25, 162.5, 243.75, 325]) {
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
    const afterAnimations = row.getAnimations({ subtree: true })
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
      timings, sameRow, sameBubble, sameAnimations, historicalRowClips,
      before, afterConfirmation, afterCleanup, settled, final,
    }
    document.documentElement.removeAttribute('data-internal-chat-start-transition')
    return result
  },
})
