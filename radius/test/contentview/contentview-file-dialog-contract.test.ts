import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(repoRoot, '..')

function readSource(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

function readWorkspaceSource(relativePath: string): string {
  return readFileSync(resolve(workspaceRoot, relativePath), 'utf8')
}

function skipWhenWorkspaceSourcesMissing(paths: readonly string[]): string | false {
  const missingPath = paths.find((path) => !existsSync(resolve(workspaceRoot, path)))
  return missingPath
    ? `Full Electron/Chromium source checkout is not available in this workspace. Missing ${missingPath}.`
    : false
}

test('Radius handles contentview file prompts with the native file dialog bridge', () => {
  const managerSource = readSource('src/renderer/features/tabs/runtime/tab-manager.ts')
  const preloadSource = readSource('src/preload/lib/browser-shell.ts')
  const mainSource = readSource('src/main/features/permissions/file-dialogs.ts')

  assert.match(managerSource, /prompt\.kind !== 'files-open'/)
  assert.match(managerSource, /showFileDialog\(request\)/)
  assert.match(managerSource, /prompt\.respond\?\.\(\{ paths: response\.paths \}\)/)
  assert.match(managerSource, /prompt\.respond\?\.\(\{ cancelled: true \}\)/)
  assert.match(preloadSource, /showFileDialog: \(request: BrowserShellFileDialogRequest\)/)
  assert.match(mainSource, /dialog\.showOpenDialog\(presentationWindow/)
  assert.match(mainSource, /presentationWindow = profileSpaceHost\(sourceWindow\)/)
})

test('Electron handle-backed WebContents route file chooser requests into files-open prompts', {
  skip: skipWhenWorkspaceSourcesMissing([
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.h',
  ]),
}, () => {
  const holderSource = readWorkspaceSource(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const holderHeader = readWorkspaceSource(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.h',
  )

  assert.match(holderHeader, /void RunFileChooser\(content::RenderFrameHost\* render_frame_host,/)
  assert.match(holderSource, /void WebContentsHolder::RunFileChooser\(/)
  assert.match(holderSource, /std::string prompt_kind = is_fsa_directory \? "files-directory"/)
  assert.match(holderSource, /: is_fsa_save\s+\? "files-save"/)
  assert.match(holderSource, /: "files-open"/)
  assert.match(holderSource, /CreateFileDialogBrowserSurfaceInfo/)
  assert.match(holderSource, /FileSelectHelper::RunFileChooser\(rfh, std::move\(upstream_listener\),/)
  assert.match(holderSource, /upstream_listener->FileSelected\(std::move\(files\), base::FilePath\(\),/)
  assert.match(holderSource, /base::TimeDelta\(\),\s+std::move\(wrapper\)/)
})
