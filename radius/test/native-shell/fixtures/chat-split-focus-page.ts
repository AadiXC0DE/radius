import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { connectPageFocus, pageFocus } from '../../../src/renderer/internal-pages/shared/page-focus'
import { focusPageEditor } from '../../../src/renderer/internal-pages/shared/page-editor-focus'
import { PageInputFocus } from '../../../src/renderer/internal-pages/shared/page-input-focus'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { PageReferenceCard } from '@inspector/chat-ui/components'
import { parseChatPageUrl } from '../../../src/shared/chat/chat-url'
import { pageContextForChat, withPageContextMention, type ChatPageContextSeed } from '../../../src/shared/chat/chat-page-context'
import { withPageContextAttachment } from '../../../src/renderer/features/chat/input/chat-page-context-attachment'
import { descriptorToTabAttachment } from '../../../src/renderer/features/chat/input/browser-shell-mention-context'
import { chatPageContextBootstrap } from '../../../src/renderer/internal-pages/chat/page-context-bootstrap'

const cards = document.createElement('div')
cards.id = 'page-context-cards'
document.body.prepend(cards)
const cardRoot = createRoot(cards)
let seed: ChatPageContextSeed | undefined = chatPageContextBootstrap.read().seed
let dismissed: string | null = null
const currentPage = () => pageContextForChat(seed, parseChatPageUrl(window.location.href), dismissed)
function renderPage() {
  const feature = withPageContextAttachment(false, currentPage(), id => { dismissed = id; renderPage() })
  flushSync(() => cardRoot.render(feature ? React.createElement(React.Fragment, null, ...feature.items.map(item =>
    React.createElement(PageReferenceCard, { key: item.id, title: item.title!, subtitle: item.subtitle,
      icon: item.icon, onRemove: () => feature.onRemove?.(item.id) }))) : null))
}
renderPage()

let editor: Editor | null = null
let pending = false
const focus = () => {
  if (!pageFocus.canFocus()) return false
  pending = !focusPageEditor(editor)
  return !pending
}
connectPageFocus()
pageFocus.bind(focus)
const inputHistory = new PageInputFocus(document, focus)
inputHistory.start()
window.contentViewPage?.onMessage('newtab:focus-input', payload => {
  if ((payload as { restore?: boolean })?.restore) inputHistory.restore()
  else focus()
})

// No autofocus: the production focus intent/readiness path must focus this
// real Tiptap editor. Mounting can deliberately happen after the host handoff.
Object.assign(window, { chatProbe: {
  attachPage(snapshot: { chatPageContext?: ChatPageContextSeed }) { seed = snapshot.chatPageContext; renderPage() },
  pageContext() {
    const mentions = withPageContextMention([], currentPage())
    return { mentions, attachments: mentions.map(mention => descriptorToTabAttachment(mention, { expandGroup: () => [] })),
      cardTitle: cards.querySelector('[data-attachment-card-title]')?.textContent?.trim() }
  },
  dismissPage() { cards.querySelector<HTMLButtonElement>('button')?.click() },
  mount() {
    if (editor) return
    editor = new Editor({ element: document.getElementById('root')!, extensions: [StarterKit], content: '<p></p>', autofocus: false })
    pageFocus.flush()
    if (pending) focus()
  },
  read: () => ({ focused: document.hasFocus() && document.activeElement === editor?.view.dom,
    text: editor?.getText() ?? '', ready: editor !== null }),
} })
