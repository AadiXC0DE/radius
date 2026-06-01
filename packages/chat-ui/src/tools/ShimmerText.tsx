import * as React from 'react'

interface ShimmerTextProps {
  children: React.ReactNode
  className?: string
}

/**
 * ShimmerText — simple CSS-driven shimmer effect.
 * Pairs with the global `shimmer-text` keyframe defined by host CSS.
 */
export const ShimmerText: React.FC<ShimmerTextProps> = ({
  children,
  className = '',
}) => (
  <span className={`shimmer-text ${className}`}>{children}</span>
)
