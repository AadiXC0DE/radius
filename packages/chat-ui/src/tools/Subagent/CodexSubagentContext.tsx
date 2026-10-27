import * as React from 'react'

export const CodexSubagentContext = React.createContext<((threadId: string) => void) | undefined>(undefined)

/** Stable per-child identity, shared by receipts, summary and detail header. */
export function CodexSubagentAvatar({ threadId, size = 16 }: { threadId: string; size?: number }) {
  let hash = 0
  for (const char of threadId) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0
  const color = ['#64a2ff', '#a783ee', '#61cdb2', '#edaa61', '#ee85b5'][hash % 5]
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0" style={{ color }}>
    {[0, 60, 120, 180, 240, 300].map(angle => <ellipse key={angle} cx="12" cy="7.4" rx="4.3" ry="6.6"
      transform={`rotate(${angle} 12 12)`} fill="currentColor" fillOpacity=".52" stroke="currentColor" strokeWidth=".5" />)}
  </svg>
}
