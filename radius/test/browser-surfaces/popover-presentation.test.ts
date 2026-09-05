import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import type { NativePasswordSavePromptBridge } from '../../src/main/features/passwords/native-password-save-prompt-bridge'
import type { PasswordSavePromptShowRequest } from '../../src/shared/password-save-prompt/contracts'

function passwordBridge(module: unknown): NativePasswordSavePromptBridge {
  const source = readFileSync(resolve(import.meta.dirname, '../../src/main/features/passwords/native-password-save-prompt-bridge.ts'), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports: { getNativePasswordSavePromptBridge?: () => NativePasswordSavePromptBridge } = {}
  runInNewContext(code, {
    exports,
    require: (name: string) => {
      // Restyling the password card must not change its native lifecycle API.
      assert.equal(name, '@main/lib/native/load-native-module')
      return { loadNativeModule: (addon: string, filename: string) => {
        assert.equal(addon, 'macos-password-save-prompt')
        assert.equal(filename, 'password_save_prompt_bridge.node')
        return module
      } }
    },
  })
  assert.ok(exports.getNativePasswordSavePromptBridge)
  return exports.getNativePasswordSavePromptBridge()
}

function request(isUpdate: boolean): PasswordSavePromptShowRequest {
  return {
    promptId: 'popover-preview', origin: 'https://example.invalid', host: 'example.invalid',
    username: 'preview-only', isUpdate, appearance: 'dark',
    overlayRect: { x: 20, y: 40, width: 800, height: 600 },
  }
}

test('save and update password cards retain their dedicated presenter and result mapping', async () => {
  for (const isUpdate of [false, true]) {
    for (const decision of ['save', 'decline', 'never', 'dismiss', 'unknown']) {
      const payload = request(isUpdate)
      const handle = Buffer.alloc(8)
      const bridge = passwordBridge({
        showPasswordSavePrompt: (id: string, sourceHandle: Buffer, json: string, onResolve: (value: string) => void) => {
          assert.equal(id, payload.promptId)
          assert.equal(sourceHandle, handle)
          assert.deepEqual(JSON.parse(json), payload)
          onResolve(decision)
          return true
        },
        hidePasswordSavePrompt: (id: string) => { assert.equal(id, payload.promptId); return true },
      })
      assert.equal(bridge.isAvailable(), true)
      assert.equal(await bridge.showPasswordSavePrompt(payload.promptId, handle, payload), decision === 'unknown' ? 'dismiss' : decision)
      assert.equal(bridge.hidePasswordSavePrompt(payload.promptId), true)
    }
  }
})

test('unavailable or failed password cards preserve dismissal semantics', async () => {
  const payload = request(false)
  const unavailable = passwordBridge(null)
  assert.equal(unavailable.isAvailable(), false)
  assert.equal(await unavailable.showPasswordSavePrompt(payload.promptId, Buffer.alloc(8), payload), 'dismiss')
  assert.equal(unavailable.hidePasswordSavePrompt(payload.promptId), false)
  const failed = passwordBridge({ showPasswordSavePrompt: () => false })
  assert.equal(await failed.showPasswordSavePrompt(payload.promptId, Buffer.alloc(8), payload), 'dismiss')
})

test('permission popovers retain compact styling independent of dialog tokens', () => {
  const native = readFileSync(resolve(import.meta.dirname, '../../native/macos-permission-popover/src/permission_popover_bridge.mm'), 'utf8')
  assert.doesNotMatch(native, /RadiusDialogStyle|MakeRadiusDialogButton|dialog-(style|button)/)
  assert.match(native, /kPopoverWidth = 250\.0/)
  assert.match(native, /kSidePadding = 14\.0/)
  assert.match(native, /NSPopover\*/)
  assert.match(native, /notNowButton\.nextKeyView = allowButton/)
  assert.match(native, /allowButton\.nextKeyView = notNowButton/)
})

test('password cards and device choosers share dialog styling without changing native routing', () => {
  const password = readFileSync(resolve(import.meta.dirname, '../../native/macos-password-save-prompt/src/password_save_prompt_bridge.mm'), 'utf8')
  assert.match(password, /RadiusDialogStyle::card/)
  assert.match(password, /RadiusDialogStyle::titleFont/)
  assert.match(password, /MakeRadiusDialogButton/)
  const chooser = readFileSync(resolve(import.meta.dirname, '../../native/macos-chooser-dialog/src/chooser_dialog_bridge.mm'), 'utf8')
  assert.match(chooser, /RadiusDialogStyle::card/)
  assert.match(chooser, /RadiusDialogStyle::titleFont/)
  assert.match(chooser, /RadiusDialogStyle::buttonHeight/)
  assert.match(chooser, /BSChooserDialogButtonBase/)
  assert.doesNotMatch(chooser, /ColorRGB\(26, 115, 232\)/)
  assert.match(chooser, /addLocalMonitorForEventsMatchingMask/)
  assert.match(chooser, /NSWindowWillCloseNotification/)
})

test('shared dialog buttons support hover in non-activating password panels', () => {
  const password = readFileSync(resolve(import.meta.dirname, '../../native/macos-password-save-prompt/src/password_save_prompt_bridge.mm'), 'utf8')
  const button = readFileSync(resolve(import.meta.dirname, '../../native/dialog-button.inc.h'), 'utf8')
  assert.match(password, /NSWindowStyleMaskNonactivatingPanel/)
  assert.match(button, /NSTrackingActiveInActiveApp/)
  assert.doesNotMatch(button, /NSTrackingActiveInKeyWindow/)
  assert.match(button, /NSTrackingMouseEnteredAndExited/)
  assert.match(button, /NSTrackingInVisibleRect/)
})
