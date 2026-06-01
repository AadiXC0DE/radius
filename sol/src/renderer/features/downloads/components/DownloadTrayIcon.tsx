import type React from 'react'

interface DownloadTrayIconProps extends React.SVGProps<SVGSVGElement> {
  showCircle?: boolean
}

export function DownloadTrayIcon({ showCircle = true, ...props }: DownloadTrayIconProps) {
  const arrowPath = showCircle
    ? 'M8 4.7v5.85m0 0 2.25-2.25M8 10.55 5.75 8.3'
    : 'M8 3.1v6.8m0 0 2.45-2.45M8 9.9 5.55 7.45'
  const arrowStrokeWidth = showCircle ? 1.28 : 1.3

  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      {showCircle ? <circle cx="8" cy="8" r="6.15" stroke="currentColor" strokeWidth="1.1" /> : null}
      <path
        d={arrowPath}
        stroke="currentColor"
        strokeWidth={arrowStrokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
