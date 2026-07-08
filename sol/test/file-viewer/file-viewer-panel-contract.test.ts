import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const FILE_VIEWER_PANEL_SOURCE = readFileSync(
  join(process.cwd(), 'src/renderer/features/file-viewer/components/file-viewer-panel.tsx'),
  'utf8',
)

test('file viewer opens and scrolls the file tree for workspace file links', () => {
  assert.match(FILE_VIEWER_PANEL_SOURCE, /function shouldOpenFileTreeForPayload/)
  assert.match(FILE_VIEWER_PANEL_SOURCE, /Boolean\(payload\.workspacePath\?\.trim\(\)\)/)
  assert.match(
    FILE_VIEWER_PANEL_SOURCE,
    /const \[fileTreeOpen, setFileTreeOpen\] = React\.useState\(\(\) => shouldOpenFileTreeForPayload\(payload\)\)/,
  )
  assert.match(FILE_VIEWER_PANEL_SOURCE, /if \(shouldOpenFileTreeForPayload\(nextPayload\)\) setFileTreeOpen\(true\)/)
  assert.match(FILE_VIEWER_PANEL_SOURCE, /collapseDirectoriesByDefault/)
  assert.match(FILE_VIEWER_PANEL_SOURCE, /scrollSelectedFileIntoView/)
  assert.match(FILE_VIEWER_PANEL_SOURCE, /selectedFileKey=\{selectedFileKey\}/)
})
