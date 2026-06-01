import * as React from 'react'

export function GradientSpinner({ size = 14, className = '' }: { size?: number; className?: string }) {
  const segments = 8
  const duration = 0.8
  const lines = [
    { x1: 12, y1: 2, x2: 12, y2: 6 },
    { x1: 16.2, y1: 7.8, x2: 19.1, y2: 4.9 },
    { x1: 18, y1: 12, x2: 22, y2: 12 },
    { x1: 16.2, y1: 16.2, x2: 19.1, y2: 19.1 },
    { x1: 12, y1: 18, x2: 12, y2: 22 },
    { x1: 7.8, y1: 16.2, x2: 4.9, y2: 19.1 },
    { x1: 2, y1: 12, x2: 6, y2: 12 },
    { x1: 7.8, y1: 7.8, x2: 4.9, y2: 4.9 },
  ]

  return (
    <>
      <style>{`
        @keyframes spinnerFade {
          0% { opacity: 1; }
          100% { opacity: 0.15; }
        }
      `}</style>
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
      >
        {lines.map((line, index) => (
          <line
            key={index}
            x1={line.x1}
            y1={line.y1}
            x2={line.x2}
            y2={line.y2}
            style={{
              animation: `spinnerFade ${duration}s linear infinite`,
              animationDelay: `${-((segments - 1 - index) / segments) * duration}s`,
            }}
          />
        ))}
      </svg>
    </>
  )
}
