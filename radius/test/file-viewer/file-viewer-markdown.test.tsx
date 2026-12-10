import assert from 'node:assert/strict'
import test from 'node:test'
import { Editor } from '@tiptap/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { FileViewerMarkdown } from '../../src/renderer/features/file-viewer/components/file-viewer-markdown'
import { markdownEditorExtensions, prepareMarkdownEditing } from '../../src/renderer/features/file-viewer/lib/file-viewer-markdown-editing'

test('Markdown previews render document structure and GFM without activating embedded content', () => {
  const content = [
    '# Release notes',
    '',
    '- [x] **Done**',
    '',
    '| Status |',
    '| --- |',
    '| Ready |',
    '',
    '[Reference](https://example.com) and [Unsafe](javascript:alert%281%29)',
    '',
    '![Diagram](https://example.com/image.png)',
    '',
    '<iframe src="https://example.com/embed"></iframe>',
  ].join('\n')
  const markup = renderToStaticMarkup(<FileViewerMarkdown content={content} truncated />)

  assert.match(markup, /<h1>Release notes<\/h1>/)
  assert.match(markup, /<strong>Done<\/strong>/)
  assert.match(markup, /<input(?=[^>]*disabled)(?=[^>]*type="checkbox")[^>]*>/)
  assert.match(markup, /<table>[\s\S]*<td>Ready<\/td>/)
  assert.match(markup, /href="https:\/\/example.com" target="_blank" rel="noopener noreferrer"/)
  assert.match(markup, /Showing the beginning of this file/)
  assert.match(markup, /Diagram/)
  assert.doesNotMatch(markup, /javascript:|<iframe|<img|image\.png/)
})

test('editing rendered Markdown preserves the source of unchanged blocks', () => {
  const original = '# Report\n\n* Keep this bullet\n* Keep [the link](https://example.com)\n\n```sh\npnpm test\n```\n'
  const draft = prepareMarkdownEditing(original)
  assert.ok(draft)
  const editor = new Editor({ element: null, extensions: markdownEditorExtensions, content: draft.document })
  try {
    assert.equal(draft.getDraft(editor.getMarkdown()), original)
    editor.commands.insertContentAt(7, { type: 'text', text: ' updated' })
    assert.equal(draft.getDraft(editor.getMarkdown()), original.replace('# Report', '# Report updated'))
  } finally {
    editor.destroy()
  }
})

test('rendered editing falls back to source when Markdown would lose content', () => {
  assert.equal(prepareMarkdownEditing('<details><summary>Notes</summary></details>'), null)
  assert.equal(prepareMarkdownEditing('![Diagram](./diagram.png)'), null)
  assert.equal(prepareMarkdownEditing('---\nlayout: article\n---\n\n# Title'), null)
  assert.ok(prepareMarkdownEditing('- [x] Done\n\n| Left | Right |\n| :--- | ---: |\n| 1 | 2 |'))
})
