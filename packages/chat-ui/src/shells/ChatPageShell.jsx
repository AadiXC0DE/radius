import * as React from 'react';
export function ChatPageShell({ children, footerSlot, className, contentWidth = 'centered', style, }) {
    const isFullWidth = contentWidth === 'full';
    return (<div className={`relative h-full w-full overflow-hidden bg-[var(--chat-canvas)] ${className ?? ''}`.trim()} style={style}>
      <div className="pointer-events-none absolute inset-0">
        <div className="chat-page-glow--primary absolute left-1/2 top-1/2 h-136 w-136 -translate-x-[65%] -translate-y-[20%] rounded-full blur-2xl"/>
        <div className="chat-page-glow--secondary absolute left-1/2 top-1/2 h-120 w-120 translate-x-[5%] translate-y-[2%] rounded-full blur-3xl"/>
      </div>
      <div className={`relative z-10 h-full pt-0 ${isFullWidth ? '' : 'px-16 pb-1'}`.trim()}>
        <div className={`relative flex h-full w-full flex-col ${isFullWidth ? '' : 'mx-auto max-w-6xl'}`.trim()}>
          <div className="min-h-0 flex-1">
            {children}
          </div>
          {footerSlot ? footerSlot : null}
        </div>
      </div>
    </div>);
}
