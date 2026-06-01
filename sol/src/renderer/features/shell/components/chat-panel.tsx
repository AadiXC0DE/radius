import * as React from 'react'
import { MessageSquare, X } from 'lucide-react'

interface ChatPanelProps {
  onClose: () => void
}

export function ChatPanel({ onClose }: ChatPanelProps) {
  return (
    <section className="browser-shell-chat-panel" aria-label="Chat panel">
      <header className="browser-shell-chat-panel__header">
        <div className="browser-shell-chat-panel__title">
          <MessageSquare size={16} strokeWidth={1.9} />
          <span>Chat</span>
        </div>
        <button
          type="button"
          className="browser-shell-chat-panel__close"
          onClick={onClose}
          aria-label="Close chat panel"
        >
          <X size={16} strokeWidth={1.9} />
        </button>
      </header>
      <div className="browser-shell-chat-panel__body">
        <p className="browser-shell-chat-panel__eyebrow">Browser shell</p>
        <h2>Inset layout preview</h2>
        <p>
          This panel uses the same inset browser layout as Inspector when chat is open.
          The browser pane keeps its live contentview mounted while the right pane slides in.
        </p>
      </div>
    </section>
  )
}
