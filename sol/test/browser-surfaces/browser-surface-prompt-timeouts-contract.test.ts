import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(repoRoot, '..')

function readWorkspaceSource(relativePath: string): string {
  return readFileSync(resolve(workspaceRoot, relativePath), 'utf8')
}

function skipWhenWorkspaceSourcesMissing(paths: readonly string[]): string | false {
  const missingPath = paths.find((path) => !existsSync(resolve(workspaceRoot, path)))
  return missingPath
    ? `Full Electron/Chromium source checkout is not available in this workspace. Missing ${missingPath}.`
    : false
}

const SOURCES = {
  browserClient: 'electron-dev/src/electron/shell/browser/electron_browser_client.cc',
  contentsViewHost: 'electron-dev/src/electron/shell/browser/api/electron_api_contents_view_host.cc',
  webContentsHolder: 'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
} as const

test('human-facing prompt requests do not race user decisions with 200ms timeouts', {
  skip: skipWhenWorkspaceSourcesMissing(Object.values(SOURCES)),
}, () => {
  const browserClient = readWorkspaceSource(SOURCES.browserClient)
  const contentsViewHost = readWorkspaceSource(SOURCES.contentsViewHost)
  const webContentsHolder = readWorkspaceSource(SOURCES.webContentsHolder)

  assert.match(browserClient, /nav-external-protocol[\s\S]*base::Minutes\(5\)/)
  assert.doesNotMatch(browserClient, /nav-external-protocol[\s\S]{0,500}base::Milliseconds\(200\)/)
  assert.match(contentsViewHost, /js-beforeunload[\s\S]*base::Minutes\(5\)/)
  assert.match(webContentsHolder, /js-beforeunload[\s\S]*base::Minutes\(5\)/)
})
