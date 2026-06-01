/**
 * PlanningTransition - Handles smooth crossfade between "Thinking" and actual content
 *
 * This component provides a seamless transition where:
 * 1. "Thinking" is shown while waiting for agent events
 * 2. When content arrives, "Thinking" fades out
 * 3. New content fades in over the planning view
 * 4. During gaps (streaming but no active work), "Thinking" fades back in
 *
 * The effect creates a smooth handoff that feels polished and responsive.
 */
import * as React from 'react'

import clsx from 'clsx'

import { ContextCompactionDivider } from './ContextCompactionDivider'
import { PlanningView } from './PlanningView'
import { AgentStreamingContext } from '../contexts/AgentStreamingContext'

interface PlanningTransitionProps {
  /** The actual content to render (rendered agent items) */
  children: React.ReactNode
  /** Whether there is actual content to show */
  hasContent: boolean
  /** Whether we're in a gap waiting for more content */
  isAwaitingMore?: boolean
  /** Shell class for the pending view. Match this to the first content shell to avoid vertical jumps. */
  planningShellClassName?: string
  planningShellStyle?: React.CSSProperties
}

export const PlanningTransition: React.FC<PlanningTransitionProps> = ({
  children,
  hasContent,
  isAwaitingMore = false,
  planningShellClassName,
  planningShellStyle,
}) => {
  const { isStreaming, isCompacting, planningStatusOverride } = React.useContext(AgentStreamingContext)

  const [showPlanning, setShowPlanning] = React.useState(!hasContent)
  const [planningFadingOut, setPlanningFadingOut] = React.useState(false)
  const [planningFadingIn, setPlanningFadingIn] = React.useState(false)
  const [contentAnimating, setContentAnimating] = React.useState(false)

  const transitionTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const hadContentOnMount = React.useRef(hasContent)
  const prevHasContent = React.useRef(hasContent)
  const prevIsAwaitingMore = React.useRef(isAwaitingMore)

  const clearTransitionTimeout = React.useCallback(() => {
    if (transitionTimeoutRef.current) {
      clearTimeout(transitionTimeoutRef.current)
      transitionTimeoutRef.current = null
    }
  }, [])

  const scheduleTransitionTimeout = React.useCallback((callback: () => void) => {
    clearTransitionTimeout()
    transitionTimeoutRef.current = setTimeout(() => {
      callback()
      transitionTimeoutRef.current = null
    }, 150)
  }, [clearTransitionTimeout])

  React.useEffect(() => clearTransitionTimeout, [clearTransitionTimeout])

  React.useEffect(() => {
    const contentJustArrived = hasContent && !prevHasContent.current
    const gapStarted = isAwaitingMore && !prevIsAwaitingMore.current
    const gapEnded = !isAwaitingMore && prevIsAwaitingMore.current

    if (contentJustArrived && showPlanning) {
      setPlanningFadingOut(true)
      setPlanningFadingIn(false)
      setContentAnimating(true)

      scheduleTransitionTimeout(() => {
        setShowPlanning(false)
        setPlanningFadingOut(false)
        setContentAnimating(false)
      })
    } else if (gapStarted && hasContent) {
      setShowPlanning(true)
      setPlanningFadingIn(true)
      setPlanningFadingOut(false)

      scheduleTransitionTimeout(() => {
        setPlanningFadingIn(false)
      })
    } else if (gapEnded && showPlanning && hasContent) {
      clearTransitionTimeout()
      setShowPlanning(false)
      setPlanningFadingOut(false)
      setPlanningFadingIn(false)
      setContentAnimating(false)
    } else if (!hasContent && !showPlanning) {
      clearTransitionTimeout()
      setShowPlanning(true)
      setPlanningFadingIn(false)
      setPlanningFadingOut(false)
    } else if (hasContent && !isAwaitingMore && showPlanning) {
      clearTransitionTimeout()
      setShowPlanning(false)
      setPlanningFadingOut(false)
      setPlanningFadingIn(false)
      setContentAnimating(false)
    }

    prevHasContent.current = hasContent
    prevIsAwaitingMore.current = isAwaitingMore
  }, [clearTransitionTimeout, hasContent, isAwaitingMore, scheduleTransitionTimeout, showPlanning])

  if (hadContentOnMount.current && !showPlanning && !isAwaitingMore) {
    return <>{children}</>
  }

  return (
    <div className="relative" data-streaming-style-part="planning-transition">
      {hasContent && (
        <div className={contentAnimating ? 'agent-item-fade-in' : ''} data-streaming-style-part="planning-content">
          {children}
        </div>
      )}

      {showPlanning && (
        <div
          data-streaming-style-part="planning-view"
          className={clsx(
            planningShellClassName ?? 'px-2 pb-2',
            planningFadingOut && 'planning-fade-out',
            planningFadingIn && 'agent-item-fade-in',
          )}
          style={planningShellStyle}
        >
          {isCompacting ? (
            <ContextCompactionDivider state="active" />
          ) : (
            <PlanningView
              isStreaming={isStreaming}
              statusText={planningStatusOverride}
            />
          )}
        </div>
      )}
    </div>
  )
}
