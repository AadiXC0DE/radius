import * as React from 'react'

/**
 * Visual shell for full-screen chat surfaces (the desktop Start Page chat
 * and the browser-shell fullscreen chat panel both render their content
 * inside this wrapper).
 *
 * Provides:
 *  - The radial-gradient background blobs, themeable through CSS vars.
 *  - The semantic base canvas color (`--chat-canvas`).
 *  - The `max-w-6xl` outer column layout by default, with an opt-in
 *    full-width content mode for surfaces that need viewport-edge chrome
 *    such as native scrollbars.
 *  - An optional `footerSlot` for the project / branch chip strip rendered
 *    below the chat (used by the desktop Start Page).
 *
 * The actual scrollable transcript + input is provided as `children`.
 */
interface ChatPageShellProps {
  children: React.ReactNode
  footerSlot?: React.ReactNode
  className?: string
  contentWidth?: 'centered' | 'full'
  style?: React.CSSProperties
}

export function ChatPageShell({
  children,
  footerSlot,
  className,
  contentWidth = 'centered',
  style,
}: ChatPageShellProps) {
  const isFullWidth = contentWidth === 'full'

  return (
    <div
      className={`relative h-full w-full overflow-hidden bg-[var(--chat-canvas)] ${className ?? ''}`.trim()}
      style={style}
    >
      <div className="pointer-events-none absolute inset-0">
        <div className="chat-page-glow--primary absolute left-1/2 top-1/2 h-136 w-136 -translate-x-[65%] -translate-y-[20%] rounded-full blur-2xl" />
        <div className="chat-page-glow--secondary absolute left-1/2 top-1/2 h-120 w-120 translate-x-[5%] translate-y-[2%] rounded-full blur-3xl" />
      </div>
      <div className={`relative z-10 h-full pt-0 ${isFullWidth ? '' : 'px-16 pb-1'}`.trim()}>
        <div className={`relative flex h-full w-full flex-col ${isFullWidth ? '' : 'mx-auto max-w-6xl'}`.trim()}>
          <div className="min-h-0 flex-1">
            {children}
          </div>
          {footerSlot ? footerSlot : null}
        </div>
      </div>
    </div>
  )
}
