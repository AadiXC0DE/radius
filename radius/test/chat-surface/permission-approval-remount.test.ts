import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

// Runtime card behavior is covered by chat-ui's PermissionApproval tests.
// These contracts cover the two separately built Radius chat hosts.
const radiusRoot = resolve(import.meta.dirname, '../..')
function readSource(path: string): string { return readFileSync(path, 'utf8') }

for (const host of ['src/renderer/features/chat/components/chat-surface.tsx', 'src/renderer/internal-pages/chat/main.tsx']) {
  test(`${host} anchors every permission type in the composer and keys it by request`, () => {
    const source = readSource(resolve(radiusRoot, host))
    assert.match(source, /permissionBanner: null/)
    assert.match(source, /questionContent[=:][\s\S]{0,500}pendingPermissionSurface\.pendingPermissionItem\?\.permissionRequest\s*\n\s*\? <PermissionApprovalCard key=\{pendingPermissionSurface\.pendingPermissionItem\.permissionRequest\.permissionId\}/)
  })
}

test('an active chat page with a pending question or plan action requests native guest focus', () => {
  const contractSource = readSource(
    resolve(radiusRoot, 'src/shared/internal-pages/contracts/chat.ts'),
  )
  const pageSource = readSource(
    resolve(radiusRoot, 'src/renderer/internal-pages/chat/main.tsx'),
  )
  const bridgeSource = readSource(
    resolve(radiusRoot, 'src/renderer/features/tabs/hooks/chat-command-bridge.ts'),
  )
  const tabsContextSource = readSource(
    resolve(radiusRoot, 'src/renderer/features/tabs/context/tabs-context.tsx'),
  )

  assert.match(contractSource, /type: 'focus-chat-action'/)
  assert.match(pageSource, /hostVisibilityState\?\.active !== true/)
  assert.match(pageSource, /type: 'focus-chat-action'/)
  assert.match(pageSource, /actionKind: 'question'/)
  assert.match(pageSource, /actionKind: 'plan'/)
  assert.match(bridgeSource, /type === 'focus-chat-action'[\s\S]*message\.browserTabId/)
  assert.match(bridgeSource, /focusContentViewGuestForTab\(command\.browserTabId\)/)
  assert.match(bridgeSource, /\[50, 150\]/)
  assert.match(
    tabsContextSource,
    /focusBoundContentViewGuestForTab\(\s*runtime\.getContentViewElement\(\),\s*activeTabId,/s,
  )
})
