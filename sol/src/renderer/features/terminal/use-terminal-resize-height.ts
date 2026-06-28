import * as React from 'react'
import { flushSync } from 'react-dom'

import { useDragHandle } from '@renderer/shared/hooks/use-drag-handle'

import {
  MAX_TERMINAL_HEIGHT_PX,
  MIN_TERMINAL_HEIGHT_PX,
} from './terminal-constants'

interface UseTerminalResizeHeightOptions {
  height: number
  onHeightChange: (height: number) => void
  onResizeEnd?: () => void
  onResizeStart?: () => void
}

export function useTerminalResizeHeight({
  height,
  onHeightChange,
  onResizeEnd,
  onResizeStart,
}: UseTerminalResizeHeightOptions) {
  const clampTerminalHeight = React.useCallback((nextHeight: number) => (
    Math.min(Math.max(nextHeight, MIN_TERMINAL_HEIGHT_PX), MAX_TERMINAL_HEIGHT_PX)
  ), [])

  const handleTerminalHeightChange = React.useCallback((nextHeight: number) => {
    // Keep the divider, tabs, and bumped chat layout under the pointer in the same frame.
    flushSync(() => onHeightChange(nextHeight))
  }, [onHeightChange])

  return useDragHandle({
    axis: 'y',
    direction: 'inverted',
    getCurrentValue: () => height,
    onChange: handleTerminalHeightChange,
    onDragEnd: onResizeEnd,
    onDragStart: onResizeStart,
    clamp: clampTerminalHeight,
  })
}
