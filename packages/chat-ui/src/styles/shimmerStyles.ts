import type { CSSProperties } from 'react'

export const shimmerTextStyles: CSSProperties = {
  background:
    'linear-gradient(90deg, currentColor 0%, currentColor 42%, rgba(190, 190, 190, 0.95) 50%, currentColor 58%, currentColor 100%)',
  backgroundSize: '250% 100%',
  WebkitBackgroundClip: 'text',
  WebkitTextFillColor: 'transparent',
  backgroundClip: 'text',
  animation: 'shimmer-sweep 1s steps(48, end) infinite',
}
