import assert from 'node:assert/strict'
import test from 'node:test'
import { parseContextMenuResponse } from '../../src/main/features/native-shell/native-context-menu-response'
import { TAB_CONTEXT_MENU_ACTIONS } from '../../src/shared/tabs/tab-context-menu'

test('Swift optional-field dismissal is cancellation, not a failed menu presentation', () => {
  assert.deepEqual(parseContextMenuResponse('{}'), { action: null })
  assert.deepEqual(parseContextMenuResponse('{"action":null}'), { action: null })
})

test('missing or malformed native replies remain failures, not successful dismissals', () => {
  for (const json of [undefined, null, '', 'null', '[]', 'false', '42', '""', '{',
    '{"action":false}', '{"action":"not-a-menu-action"}', '{"error":"cannot-attach"}']) {
    assert.equal(parseContextMenuResponse(json), null, String(json))
  }
})

test('project settings and other semantic menu actions keep native ownership and stable targets', () => {
  for (const action of TAB_CONTEXT_MENU_ACTIONS) {
    const response = { action, handledInNative: true, targetGroupId: 'group',
      targetSavedGroupId: 'saved', targetBookmarkFolderId: 'folder', targetSpaceId: 'space' }
    assert.deepEqual(parseContextMenuResponse(JSON.stringify(response)), response)
  }
})

test('dismissal cannot accidentally carry an action or native ownership', () => {
  assert.deepEqual(parseContextMenuResponse('{"action":null,"handledInNative":true,"targetGroupId":"old"}'),
    { action: null })
  assert.deepEqual(parseContextMenuResponse('{"action":"open-project-settings","handledInNative":"true","targetGroupId":42}'),
    { action: 'open-project-settings' })
})
