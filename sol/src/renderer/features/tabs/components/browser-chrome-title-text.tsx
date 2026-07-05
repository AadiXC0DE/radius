import * as React from 'react'

import { DEFAULT_CHAT_CHROME_TITLE } from '@renderer/features/tabs/lib/browser-tab-title'

type BrowserChromeTitleTextProps = {
  animateFromNewChat?: boolean
  animationIdentity?: string | null
  className?: string
  diffStats?: BrowserChromeTitleDiffStats | null
  title: string
}

type BrowserChromeTitleDiffStats = {
  additions: number
  deletions: number
}

const rememberedTitleByAnimationIdentity = new Map<string, string>()

function normalizeDiffStats(diffStats: BrowserChromeTitleDiffStats | null | undefined): BrowserChromeTitleDiffStats {
  return {
    additions: Math.max(0, Number(diffStats?.additions) || 0),
    deletions: Math.max(0, Number(diffStats?.deletions) || 0),
  }
}

function renderDiffTitle(
  className: string | undefined,
  title: string,
  diffStats: BrowserChromeTitleDiffStats | null | undefined,
) {
  const { additions, deletions } = normalizeDiffStats(diffStats)
  return (
    <span
      className={className}
      data-browser-chrome-diff-title="true"
      aria-label={title}
    >
      <span className="browser-chrome-diff-title__addition">+{additions}</span>
      <span className="browser-chrome-diff-title__deletion">-{deletions}</span>
    </span>
  )
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function rememberTitleForAnimationIdentity(animationIdentity: string | null | undefined, title: string): void {
  if (!animationIdentity) return

  const rememberedTitle = rememberedTitleByAnimationIdentity.get(animationIdentity)
  if (title === DEFAULT_CHAT_CHROME_TITLE && rememberedTitle && rememberedTitle !== DEFAULT_CHAT_CHROME_TITLE) {
    return
  }

  rememberedTitleByAnimationIdentity.set(animationIdentity, title)
}

export function BrowserChromeTitleText({
  animateFromNewChat = false,
  animationIdentity = null,
  className,
  diffStats,
  title,
}: BrowserChromeTitleTextProps) {
  const [displayTitle, setDisplayTitle] = React.useState(title)
  const [isTyping, setIsTyping] = React.useState(false)
  const previousTitleRef = React.useRef(title)
  const timerRef = React.useRef<number | null>(null)
  const mountedRef = React.useRef(false)

  React.useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
    }
  }, [])

  React.useEffect(() => {
    const rememberedTitle = animationIdentity
      ? rememberedTitleByAnimationIdentity.get(animationIdentity)
      : undefined
    const previousTitle = animationIdentity
      ? rememberedTitle
      : previousTitleRef.current

    if (!mountedRef.current) {
      mountedRef.current = true
      previousTitleRef.current = title
      rememberTitleForAnimationIdentity(animationIdentity, title)
      setDisplayTitle(title)
      setIsTyping(false)
      return
    }

    if (
      !animateFromNewChat ||
      prefersReducedMotion() ||
      previousTitle !== DEFAULT_CHAT_CHROME_TITLE ||
      title === DEFAULT_CHAT_CHROME_TITLE
    ) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
      previousTitleRef.current = title
      rememberTitleForAnimationIdentity(animationIdentity, title)
      setDisplayTitle(title)
      setIsTyping(false)
      return
    }

    let charIndex = 0
    const typeNextCharacter = () => {
      charIndex += 1
      setDisplayTitle(title.slice(0, charIndex))
      if (charIndex < title.length) {
        timerRef.current = window.setTimeout(typeNextCharacter, 22)
      } else {
        timerRef.current = null
        setIsTyping(false)
      }
    }

    previousTitleRef.current = title
    rememberTitleForAnimationIdentity(animationIdentity, title)
    setDisplayTitle('')
    setIsTyping(true)
    timerRef.current = window.setTimeout(typeNextCharacter, 22)

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [animateFromNewChat, animationIdentity, title])

  if (diffStats !== undefined) {
    return renderDiffTitle(className, displayTitle, diffStats)
  }

  if (!isTyping) {
    return <span className={className}>{displayTitle}</span>
  }

  return (
    <span className={className} data-browser-chrome-title-typing="true">
      <span className="browser-chrome-title-text__measure">{title}</span>
      <span className="browser-chrome-title-text__typed">{displayTitle}</span>
    </span>
  )
}
