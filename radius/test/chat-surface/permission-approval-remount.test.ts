import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

// Source-level guarantee that the permission approval card's local
// state (selected option, guidance text, submitting flag) is reset by
// React remount semantics rather than by a prop-into-state useEffect.
//
// `PermissionApprovalCard` keeps three pieces of `useState`; if a
// future change reintroduces a `useEffect(() => { setSelected(...);
// setGuidance(''); setPending(false) }, [...])` it would silently
// shadow the new prompt's defaultDecision. The expected pattern is:
//
//   - `PermissionApprovalCard` exposes `useState` initializers that
//     pick up `defaultDecision` on mount; nothing inside the component
//     mirrors the prop into state.
//   - The chat surface anchors the card on the latest pending prompt
//     and passes `key={request.permissionId}` so React remounts the
//     card whenever a new permission id arrives. The fresh
//     `useState(defaultDecision)` initializer fires automatically.
//
// These two assertions are the regression contract.

const radiusRoot = resolve(import.meta.dirname, '../..')
const repoRoot = resolve(radiusRoot, '..')

function readSource(absolutePath: string): string {
  return readFileSync(absolutePath, 'utf8')
}

test('PermissionApprovalCard relies on remount, not on a reset useEffect', () => {
  const cardSource = readSource(
    resolve(repoRoot, 'packages/chat-ui/src/tools/PermissionApproval.tsx'),
  )

  // Three useState calls remain — the card still owns local state.
  assert.match(cardSource, /useState<AgentPermissionDecisionId>\(defaultDecision\)/)
  assert.match(cardSource, /useState\(''\)/)
  assert.match(cardSource, /useState\(false\)/)

  // No reset-on-prop-change effect should exist. The earlier shape
  // was `useEffect(() => { setSelected(defaultDecision); ... }, [...])`;
  // assert it isn't there.
  assert.doesNotMatch(
    cardSource,
    /useEffect\([\s\S]{0,400}?setSelected\(defaultDecision\)[\s\S]{0,200}?\}, \[/,
  )
})

test('chat-surface passes key={permissionId} to PermissionApprovalCard for remount-on-new-prompt', () => {
  const surfaceSource = readSource(
    resolve(radiusRoot, 'src/renderer/features/chat/components/chat-surface.tsx'),
  )

  assert.match(
    surfaceSource,
    /<PermissionApprovalCard[\s\S]*?key=\{[^}]*permissionRequest\?\.permissionId\}/,
  )
})

test('permission approval submit button uses the chat input send theme', () => {
  const cardSource = readSource(
    resolve(repoRoot, 'packages/chat-ui/src/tools/PermissionApproval.tsx'),
  )
  const actionCardStylesSource = readSource(
    resolve(repoRoot, 'packages/chat-ui/src/components/actionCardStyles.ts'),
  )

  assert.match(cardSource, /actionCardPrimaryButtonClassName/)
  assert.match(actionCardStylesSource, /bg-\[var\(--chat-input-send-bg\)\]/)
  assert.match(actionCardStylesSource, /text-\[var\(--chat-input-send-fg\)\]/)
  assert.match(actionCardStylesSource, /hover:bg-\[var\(--chat-input-send-bg-hover\)\]/)
  assert.match(actionCardStylesSource, /rounded-2xl/)
  assert.match(actionCardStylesSource, /p-2/)
  assert.doesNotMatch(cardSource, /inline-flex h-9[^\n"]*bg-neutral-950/)
})

test('permission approval banner shares the chat input horizontal gutter', () => {
  const layoutSource = readSource(
    resolve(radiusRoot, 'src/renderer/features/chat/components/chat-surface-layout.tsx'),
  )

  assert.match(
    layoutSource,
    /\{permissionBanner \? \(\s*<div className="px-2">\s*\{permissionBanner\}\s*<\/div>/,
  )
})

test('permission approval supports arrow-key selection without stealing guidance cursor movement', () => {
  const cardSource = readSource(
    resolve(repoRoot, 'packages/chat-ui/src/tools/PermissionApproval.tsx'),
  )

  assert.match(cardSource, /window\.addEventListener\('keydown', handleKeyDown, true\)/)
  assert.match(cardSource, /event\.key === 'ArrowDown'/)
  assert.match(cardSource, /event\.key === 'ArrowUp'/)
  assert.match(cardSource, /decisionIdsRef\.current/)
  assert.match(cardSource, /setSelected\(\(current\) =>/)
  assert.match(cardSource, /selectedRef\.current = nextDecision/)
  assert.match(cardSource, /targetIsGuidanceInput\(event\.target\)/)
  assert.match(cardSource, /event\.key === 'Enter'/)
  assert.match(cardSource, /submitRef\.current\(\)/)
})

test('permission approval requires guidance before submitting the deny guidance option', () => {
  const cardSource = readSource(
    resolve(repoRoot, 'packages/chat-ui/src/tools/PermissionApproval.tsx'),
  )

  assert.match(cardSource, /const trimmedGuidance = guidance\.trim\(\)/)
  assert.match(cardSource, /options\.allowEmptyGuidance !== true/)
  assert.match(cardSource, /guidanceTextareaRef\.current\?\.focus\(\)/)
  assert.match(cardSource, /const submitLabel = selectedRequiresGuidance \? 'Add note'/)
  assert.match(cardSource, /aria-disabled=\{selectedRequiresGuidance \|\| undefined\}/)
  assert.match(cardSource, /disabled=\{disabled\}/)
  assert.match(cardSource, /submit\(denyDecision, \{ allowEmptyGuidance: true \}\)/)
})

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
