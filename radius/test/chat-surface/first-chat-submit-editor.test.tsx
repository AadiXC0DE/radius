// @vitest-environment jsdom
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Editor } from '@tiptap/react'
import { expect, it, vi } from 'vitest'
import { ChatInput } from '../../../packages/chat-ui/src/composer/ChatInput'
import type { ChatInputEditorContent } from '../../../packages/chat-ui/src/composer/composerTypes'
import { FirstChatSubmit, matchesSubmittedChatDraft } from '../../src/renderer/internal-pages/chat/first-chat-submit'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

it.each(['unchanged', 'new text', 'new link', 'rejected'] as const)(
  'first-submit acknowledgement handles a recording and linked draft: %s', async change => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    const outbox = new FirstChatSubmit()
    const initialHtml = '<p>Check <a href="https://example.com/old">this recording</a></p>'
    let editorRef: React.MutableRefObject<Editor | null>
    let submitted: ChatInputEditorContent | undefined
    let draft = { text: 'Check this recording', html: initialHtml }
    let attachments = [{ id: 'recording', originalName: 'screen.mov', absolutePath: '/tmp/screen.mov', mimeType: 'video/quicktime' }]
    let pending: Promise<unknown> | undefined
    function Harness() {
      const [content, setContent] = React.useState(draft)
      return <ChatInput value={content.text} onChange={() => {}} editor={{
        htmlValue: content.html,
        onEditorReady: ref => { editorRef = ref },
        onContentChange: next => { draft = next; setContent(next) },
        onSendWithContent: value => {
          submitted = value
          const snapshot = { text: value.plainText ?? value.text, html: value.html }
          pending = outbox.submit({ clientMessageId: 'first', prompt: value.text, htmlContent: value.html, imageAttachments: attachments }, () => {}, result => {
            if (!result.ok) return
            if (matchesSubmittedChatDraft(draft, snapshot)) editorRef.current?.commands.clearContent()
            attachments = attachments.filter(item => item.id !== 'recording')
          })
        },
      }} attachments={{ items: [{ id: 'recording', kind: 'file', title: 'screen.mov', countsForSubmit: true }] }} />
    }
    try {
      await act(async () => { root.render(<Harness />) })
      const editor = editorRef!.current!
      // Synchronize the canonical HTML emitted by the real mounted editor.
      await act(async () => { editor.commands.setContent(initialHtml) })
      await act(async () => { editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
      expect(submitted?.text).toContain('[this recording](https://example.com/old)')
      expect(submitted?.plainText).toBe('Check this recording')
      expect(editor.getText()).toBe('Check this recording')
      if (change === 'new text') await act(async () => { editor.commands.setContent('<p>A new draft</p>') })
      if (change === 'new link') await act(async () => { editor.commands.setContent(initialHtml.replace('/old', '/new')) })
      await act(async () => {
        outbox.settle(change === 'rejected'
          ? { clientMessageId: 'first', ok: false, error: 'delivery failed' }
          : { clientMessageId: 'first', ok: true, browserTabId: 1, chatId: 'chat' })
        await pending
      })
      expect(editor.getText()).toBe(change === 'unchanged' ? '' : change === 'new text' ? 'A new draft' : 'Check this recording')
      if (change === 'new link') expect(editor.getHTML()).toContain('https://example.com/new')
      expect(attachments.length).toBe(change === 'rejected' ? 1 : 0)
    } finally {
      outbox.dispose()
      await act(async () => { root.unmount() })
      container.remove()
      vi.unstubAllGlobals()
    }
  },
)
