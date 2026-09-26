import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { resolveElectronSourcePath } from '../helpers/electron-source.ts'

import {
  syncSplitViewportRectsForLayout,
} from '../../src/renderer/features/tabs/lib/split-viewport-sync.ts'
import type { TabSlotsState } from '../../src/renderer/features/tabs/lib/tab-slots.ts'

const radiusRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(radiusRoot, '..')
const electronSrcRoot = process.env.INSPECTOR_ELECTRON_SRC_ROOT?.trim() || null

function readRadiusSource(relativePath: string): string {
  return readFileSync(resolve(radiusRoot, relativePath), 'utf8')
}

function readWorkspaceSource(relativePath: string): string {
  const electronPrefix = 'electron-dev/src/'
  if (electronSrcRoot && relativePath.startsWith(electronPrefix)) {
    return readFileSync(
      resolve(electronSrcRoot, relativePath.slice(electronPrefix.length)),
      'utf8',
    )
  }
  return readFileSync(resolve(workspaceRoot, relativePath), 'utf8')
}

const electronContentViewElementSource = readWorkspaceSource(
  'electron-dev/src/electron/lib/renderer/content-view/content-view-element.ts',
)
const electronContentViewTypesSource = readWorkspaceSource(
  'electron-dev/src/electron/npm/contentview-element.d.ts',
)
const radiusContentViewRuntimeSource = readRadiusSource(
  'src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
)
const radiusBrowserCellContentSource = readRadiusSource(
  'src/renderer/features/shell/components/browser-cell-content.tsx',
)
const radiusBrowserShellFrameSource = readRadiusSource(
  'src/renderer/features/shell/components/browser-shell-frame-shell.tsx',
)
const radiusBrowserFrameSource = readRadiusSource(
  'src/renderer/features/shell/components/browser-frame.tsx',
)
const radiusNativeBrowserHostAppSource = readRadiusSource(
  'src/renderer/app/native-browser-host-app.tsx',
)
const radiusBrowserSplitCellSource = readRadiusSource(
  'src/renderer/features/shell/components/browser-split-cell.tsx',
)
const radiusViewportGeometryControllerSource = readRadiusSource(
  'src/shared/native-shell/viewport-geometry-controller.ts',
)
const electronBrowserWindowSource = readWorkspaceSource(
  'electron-dev/src/electron/shell/browser/api/electron_api_browser_window.cc',
)
const electronWebContentsNativeSource = readWorkspaceSource(
  'electron-dev/src/electron/shell/renderer/api/electron_api_web_contents_native.cc',
)
const electronWebContentsHolderHeaderSource = readWorkspaceSource(
  'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.h',
)
const electronWebContentsHolderSource = readWorkspaceSource(
  'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
)
const electronWebContentsHolderMacSource = readWorkspaceSource(
  'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder_mac.mm',
)
const electronViewportSource = readWorkspaceSource(
  'electron-dev/src/electron/shell/browser/api/electron_api_viewport.cc',
)
const electronRenderWidgetHostViewMacSource = readWorkspaceSource(
  'electron-dev/src/content/browser/renderer_host/render_widget_host_view_mac.mm',
)

function sourceSection(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `missing source marker: ${startMarker}`)
  const end = source.indexOf(endMarker, start + startMarker.length)
  assert.notEqual(end, -1, `missing source end marker: ${endMarker}`)
  return source.slice(start, end)
}

const movedSplitLayout: TabSlotsState = {
  activeSlotId: 'slot-split',
  focusedCellId: 'cell-third',
  slots: [
    {
      id: 'slot-split',
      root: {
        kind: 'split',
        id: 'split-horizontal',
        axis: 'horizontal',
        children: [
          { kind: 'leaf', id: 'cell-first', tabId: 1 },
          { kind: 'leaf', id: 'cell-third', tabId: 3 },
          {
            kind: 'split',
            id: 'split-nested',
            axis: 'vertical',
            children: [
              { kind: 'leaf', id: 'cell-second', tabId: 2 },
              { kind: 'leaf', id: 'cell-fourth', tabId: 4 },
            ],
          },
        ],
      },
    },
    {
      id: 'slot-single',
      root: { kind: 'leaf', id: 'cell-single', tabId: 5 },
    },
  ],
}

test('split viewport sync flushes every bound contentview in committed layout order', () => {
  const calls: string[] = []
  const elements = new Map<string, Pick<ContentViewElement, 'syncViewportRect'>>(
    ['cell-first', 'cell-third', 'cell-second', 'cell-fourth', 'cell-single'].map((cellId) => [
      cellId,
      {
        syncViewportRect: () => {
          calls.push(cellId)
          return true
        },
      },
    ]),
  )

  const result = syncSplitViewportRectsForLayout(movedSplitLayout, (cellId) =>
    elements.get(cellId),
  )

  assert.deepEqual(calls, [
    'cell-first',
    'cell-third',
    'cell-second',
    'cell-fourth',
    'cell-single',
  ])
  assert.deepEqual(result.attemptedCellIds, calls)
  assert.deepEqual(result.syncedCellIds, calls)
  assert.deepEqual(result.missingCellIds, [])
  assert.deepEqual(result.failedCellIds, [])
})

test('split viewport sync keeps flushing other panes when a contentview is stale', () => {
  const calls: string[] = []
  const elements = new Map<string, Partial<Pick<ContentViewElement, 'syncViewportRect'>>>([
    [
      'cell-first',
      {
        syncViewportRect: () => {
          calls.push('cell-first')
          return true
        },
      },
    ],
    ['cell-third', {}],
    [
      'cell-second',
      {
        syncViewportRect: () => {
          calls.push('cell-second')
          return false
        },
      },
    ],
    [
      'cell-fourth',
      {
        syncViewportRect: () => {
          calls.push('cell-fourth')
          throw new Error('native view already detached')
        },
      },
    ],
    [
      'cell-single',
      {
        syncViewportRect: () => {
          calls.push('cell-single')
          return true
        },
      },
    ],
  ])

  const result = syncSplitViewportRectsForLayout(movedSplitLayout, (cellId) =>
    elements.get(cellId),
  )

  assert.deepEqual(calls, ['cell-first', 'cell-second', 'cell-fourth', 'cell-single'])
  assert.deepEqual(result.attemptedCellIds, [
    'cell-first',
    'cell-third',
    'cell-second',
    'cell-fourth',
    'cell-single',
  ])
  assert.deepEqual(result.syncedCellIds, ['cell-first', 'cell-single'])
  assert.deepEqual(result.missingCellIds, ['cell-third', 'cell-second'])
  assert.deepEqual(result.failedCellIds, ['cell-fourth'])
})

test('Electron contentview exposes the public viewport rect sync used after split moves', () => {
  assert.match(electronContentViewElementSource, /syncViewportRect\s*\(\): boolean/)
  assert.match(electronContentViewElementSource, /const syncRect = \(this as any\)\.__viewportSyncRect/)
  assert.match(electronContentViewElementSource, /viewportRectSync: true/)
  assert.match(electronContentViewTypesSource, /syncViewportRect\(\): boolean/)
})

test('Electron webcontents-only viewports survive transient DOM reorder disconnects', () => {
  const connected = sourceSection(
    electronContentViewElementSource,
    'connectedCallback()',
    'attributeChangedCallback(name: string, oldValue: any, newValue: any)',
  )
  const disconnectedStart = sourceSection(
    electronContentViewElementSource,
    'disconnectedCallback()',
    'const state = overlayStates.get(this)',
  )

  assert.match(connected, /__webContentsOnlyDisconnectTimer/)
  assert.match(connected, /window\.clearTimeout\(pendingWebContentsOnlyDisconnectTimer\)/)
  assert.match(connected, /__webContentsOnlyDisconnectToken/)
  assert.match(connected, /this\.hasAttribute\('webcontents-only'\)/)
  assert.match(connected, /const scheduleSyncRect = \(this as any\)\.__viewportScheduleSyncRect/)
  assert.match(connected, /scheduleSyncRect\(\)/)

  assert.match(disconnectedStart, /__webContentsOnlyDisconnectTeardownReady/)
  assert.match(disconnectedStart, /window\.setTimeout/)
  assert.match(disconnectedStart, /this\.isConnected/)
  assert.match(disconnectedStart, /this\.__runDisconnectedCallbackTeardown\(\)/)
  assert.match(disconnectedStart, /return/)
  assert.ok(disconnectedStart.indexOf('window.setTimeout') < disconnectedStart.indexOf('viewport.destroy?.()'))
  assert.ok(disconnectedStart.indexOf('return;') < disconnectedStart.indexOf('const native = nativeImpls.get(this)'))
})

test('Electron viewport binding is idempotent across repeated split-move rect syncs', () => {
  const ensureBound = sourceSection(
    electronWebContentsNativeSource,
    'bool EnsureBound()',
    'void Bind_(gin::Arguments* args)',
  )
  const factoryGuard = ensureBound.indexOf('if (!factory_.is_bound())')
  const factoryBind = ensureBound.indexOf('factory_.BindNewEndpointAndPassReceiver')
  const viewportReset = ensureBound.indexOf('viewport_.reset();')
  const clientReset = ensureBound.indexOf('client_receiver_.reset();')
  const clientBind = ensureBound.indexOf('client_receiver_.BindNewEndpointAndPassRemote')

  assert.match(ensureBound, /if \(viewport_\.is_bound\(\)\)/)
  assert.notEqual(factoryGuard, -1)
  assert.notEqual(factoryBind, -1)
  assert.ok(factoryGuard < factoryBind)
  assert.notEqual(viewportReset, -1)
  assert.notEqual(clientReset, -1)
  assert.notEqual(clientBind, -1)
  assert.ok(viewportReset < clientBind)
  assert.ok(clientReset < clientBind)
})

test('legacy DOM-hosted split commits retain immediate and post-layout viewport sync', () => {
  const onCommitted = sourceSection(
    radiusContentViewRuntimeSource,
    'onCommitted: (commit) => {',
    'onFocusCommitted: ({ cellId, outcome, tabId, targetHandle }) => {',
  )

  assert.match(onCommitted, /if \(commit\.syncViewport\)/)
  assert.match(
    onCommitted,
    /syncSplitViewportRectsForLayout\(\s*commit\.snapshot\.splits,\s*activeContentViewRegistry\.getCell,\s*\)/,
  )
  assert.match(
    onCommitted,
    /window\.requestAnimationFrame\(\(\) => \{\s*syncSplitViewportRectsForLayout\(\s*tabSlotsRef\.current,\s*activeContentViewRegistry\.getCell,\s*\)\s*\}\)/,
  )
  assert.doesNotMatch(onCommitted, /logSplitMoveViewportDebug/)
})

test('native AppKit panes bypass DOM contentview mounts and use one BrowserWindow viewport batch', () => {
  assert.match(radiusNativeBrowserHostAppSource, /data-native-browser-content-host=""/)
  assert.doesNotMatch(radiusNativeBrowserHostAppSource, /BrowserFrame|BrowserSplitLayout/)
  assert.doesNotMatch(radiusBrowserFrameSource, /NativeBrowserFrameHost|nativeViewportHosting/)
  assert.doesNotMatch(radiusBrowserShellFrameSource, /nativeViewportHosting/)
  assert.doesNotMatch(radiusBrowserSplitCellSource, /nativeViewportHosting/)
  assert.doesNotMatch(radiusBrowserSplitCellSource, /NativeHostedWebContentsBridge/)
  assert.doesNotMatch(radiusBrowserSplitCellSource, /renderNativeCompatibilitySurface/)
  assert.doesNotMatch(radiusBrowserSplitCellSource, /data-native-renderer-surface=/)
  assert.doesNotMatch(radiusBrowserSplitCellSource, /data-native-viewport-host=/)
  assert.doesNotMatch(radiusBrowserCellContentSource, /nativeViewportHosting/)
  assert.match(
    radiusViewportGeometryControllerSource,
    /target\.setBrowserTabViewports\(viewports\)/,
  )
  assert.match(
    electronBrowserWindowSource,
    /SetBrowserTabViewports\(v8::Isolate\* isolate,/,
  )
  assert.match(electronBrowserWindowSource, /browser_tab_viewports_/)
})

test('renderer viewport preserves forced sync and structured bind diagnostics without temporary logging', () => {
  const sync = sourceSection(electronContentViewElementSource, 'syncViewportRect(): boolean', 'whenBound(): Promise<void>')
  assert.match(sync, /__viewportSyncRect/)
  assert.match(sync, /syncRect\(\)/)
  assert.match(sync, /__viewportScheduleSyncRect/)
  assert.match(sync, /scheduleSyncRect\(\)/)
  assert.match(electronWebContentsNativeSource, /viewport_->SyncElementViewportRect\(bounds\)/)
  assert.match(electronWebContentsNativeSource, /result\.Set\("frameSinkIdValid", fsid_valid\)/)
  assert.match(electronWebContentsNativeSource, /result\.Set\("localSurfaceIdValid", lsid_valid\)/)
  assert.match(electronWebContentsNativeSource, /diagnostics->holder_should_show/)
  assert.doesNotMatch(electronContentViewElementSource, /\[CV\]\[H2\]/)
  assert.doesNotMatch(electronWebContentsNativeSource, /\[CV\]\[H2\]/)
})

test('native viewport retains holder attachment and visibility ownership without temporary logging', () => {
  const attach = sourceSection(electronViewportSource, 'void Viewport::AttachHolderViewToWindow()', 'bool Viewport::ShowRetainedFramePreviewForHolder')
  assert.match(attach, /view->parent\(\) != content_view/)
  assert.match(attach, /view->SetProperty\(views::kViewIgnoredByLayoutKey, true\)/)
  assert.match(attach, /view->SetVisible\(element_visible_\)/)
  assert.match(attach, /view->SetBoundsRect\(\*last_element_viewport_rect_\)/)
  assert.match(attach, /content_view->AddChildViewRaw\(view\)/)
  assert.match(electronViewportSource, /holder_should_show = ShouldShowHolderForViewport\(holder, wc\)/)
  assert.match(electronViewportSource, /ShowHolderForViewport\(wc, holder_was_already_content_visible\)/)
  assert.match(electronViewportSource, /SynchronizeVisualPropertiesForViewport\(wc\)/)
  assert.doesNotMatch(electronViewportSource, /\[CV\]\[H3\]/)
})

test('native viewport recovers guest surfaces when split panes move without resizing', () => {
  const syncRect = sourceSection(
    electronViewportSource,
    'void Viewport::SyncElementViewportRect(const gfx::Rect& bounds)',
    'double Viewport::TimeSinceOrZero',
  )
  const recovery = sourceSection(
    electronWebContentsHolderSource,
    'void WebContentsHolder::RecoverGuestSurfaceAfterViewportMove()',
    'void WebContentsHolder::EnsureSurfaceRecoveryPasses',
  )

  assert.match(electronWebContentsHolderHeaderSource, /void RecoverGuestSurfaceAfterViewportMove\(\)/)
  assert.match(
    electronWebContentsHolderHeaderSource,
    /gfx::Size GuestViewportRecoverySize\(\s*content::RenderWidgetHostView\* view\) const/,
  )
  assert.match(syncRect, /const bool moved_without_resize =/)
  assert.match(syncRect, /previous_bounds->size\(\) == bounds\.size\(\)/)
  assert.match(syncRect, /previous_bounds->x\(\) != bounds\.x\(\)/)
  assert.match(syncRect, /previous_bounds->y\(\) != bounds\.y\(\)/)
  assert.match(syncRect, /RecoverGuestSurfaceAfterViewportMove\(\)/)
  assert.match(syncRect, /if \(moved_without_resize && element_visible_\)/)
  assert.match(syncRect, /HideRetainedFramePreview\(\s*\/\*fresh_frame=\*\/false,\s*"viewport-move"\)/)
  assert.match(recovery, /RecoverGuestSurfaceForVisibleViewport\("viewport-move-recovery"\)/)
  assert.match(recovery, /viewport-move-recovery-delayed/)
  assert.match(recovery, /const bool viewport_move_recovery =/)
  assert.match(recovery, /source\.find\("viewport-move-recovery"\) == 0/)
  assert.match(recovery, /GuestViewportRecoverySize\(view\)/)
  assert.match(recovery, /web_contents_->WasShown\(\)/)
  assert.match(recovery, /view_size != target_size/)
  assert.match(recovery, /view->SetSize\(pulse_size\)/)
  assert.match(recovery, /view->SetSize\(target_size\)/)
  assert.match(recovery, /!viewport_move_recovery/)
  assert.match(recovery, /rwhi->SynchronizeVisualPropertiesIgnoringPendingAck\(\)/)
  assert.match(recovery, /EnsureSurfaceRecoveryPasses\(\s*\/\*attempts_left=\*\/14\)/)
})

test('native surface recovery treats the split viewport as the authoritative target size', () => {
  const recoverySize = sourceSection(
    electronWebContentsHolderSource,
    'gfx::Size WebContentsHolder::GuestViewportRecoverySize',
    'gfx::Rect WebContentsHolder::GuestNativeViewBoundsInWindow',
  )
  const recoveryPasses = sourceSection(
    electronWebContentsHolderSource,
    'void WebContentsHolder::RunSurfaceRecoveryPasses',
    'gfx::Size WebContentsHolder::GuestViewportRecoverySize',
  )

  assert.match(recoverySize, /current_guest_visible_bounds_\.size\(\)/)
  assert.match(recoverySize, /bound_viewport_->last_element_viewport_rect\(\)->size\(\)/)
  assert.match(recoverySize, /view->GetViewBounds\(\)\.size\(\)/)
  assert.ok(
    recoverySize.indexOf('current_guest_visible_bounds_.size()') <
      recoverySize.indexOf('bound_viewport_->last_element_viewport_rect()->size()'),
  )
  assert.ok(
    recoverySize.indexOf('bound_viewport_->last_element_viewport_rect()->size()') <
      recoverySize.indexOf('view->GetViewBounds().size()'),
  )
  assert.match(recoveryPasses, /const gfx::Size current_size = GuestViewportRecoverySize\(view\)/)
})

test('mac native view sync refreshes compositor properties for moved split panes', () => {
  const macSync = sourceSection(
    electronWebContentsHolderMacSource,
    'void WebContentsHolder::SyncGuestNativeViewWithViewport()',
    'void WebContentsHolder::DetachGuestNativeViewFromWindow()',
  )

  assert.match(macSync, /const bool moved_without_resize =/)
  assert.match(macSync, /web_contents_->WasShown\(\)/)
  assert.doesNotMatch(macSync, /force_reinsert_for_move/)
  assert.doesNotMatch(macSync, /holder\.native-view-sync:force-reinsert/)
  assert.doesNotMatch(macSync, /displayIfNeeded/)
  assert.match(macSync, /\[guest_native_view removeFromSuperview\]/)
  assert.match(macSync, /\[window_content_view addSubview:guest_native_view/)
  assert.match(macSync, /\[guest_native_view setNeedsDisplay:YES\]/)
  assert.match(macSync, /\[window_content_view setNeedsDisplayInRect:previous_frame\]/)
  assert.match(macSync, /GuestViewportRecoverySize\(render_widget_view\)/)
  assert.match(macSync, /render_widget_view->SetSize\(target_size\)/)
  assert.match(macSync, /view_size != target_size/)
  assert.doesNotMatch(macSync, /pulse_size/)
  assert.match(macSync, /ShowAndSyncRenderWidgetForViewport\(/)
  assert.match(macSync, /native-view-sync-pre-attach/)
  assert.match(macSync, /rwhi->SynchronizeVisualPropertiesIgnoringPendingAck\(\)/)
})

test('mac split pane moves publish render widget window bounds for paint and input', () => {
  const macBoundsPublisher = sourceSection(
    electronWebContentsHolderMacSource,
    'void PublishRenderWidgetBoundsInWindow',
    'bool ShowAndSyncRenderWidgetForViewport',
  )
  const macShowSync = sourceSection(
    electronWebContentsHolderMacSource,
    'bool ShowAndSyncRenderWidgetForViewport',
    'void EnsureWindowAcceptsMouseMovedEventsForGuest',
  )
  const macSync = sourceSection(
    electronWebContentsHolderMacSource,
    'void WebContentsHolder::SyncGuestNativeViewWithViewport()',
    'void WebContentsHolder::DetachGuestNativeViewFromWindow()',
  )

  assert.match(macBoundsPublisher, /RenderWidgetHostViewMac/)
  assert.match(macBoundsPublisher, /OnBoundsInWindowChanged\(bounds_in_window,\s*attached_to_window\)/)
  assert.match(macBoundsPublisher, /SynchronizeVisualPropertiesIgnoringPendingAck\(\)/)
  assert.match(macShowSync, /ShowWithVisibility\(\s*content::PageVisibilityState::kVisible\)/)
  assert.ok(macShowSync.indexOf('if (attached_to_window)') < macShowSync.indexOf('ShowWithVisibility'))
  assert.match(macShowSync, /render_widget_view->SetSize\(target_size\)/)
  assert.match(macShowSync, /PublishRenderWidgetBoundsInWindow/)
  assert.match(macSync, /if \(surface_hosted_\)/)
  assert.match(macSync, /ShowAndSyncRenderWidgetForViewport\(\s*web_contents_\.get\(\),\s*GuestNativeViewBoundsInWindow\(\),\s*bound_viewport_->element_visible\(\),\s*wc_id_,\s*"surface-hosted-sync"\)/)
  assert.match(macSync, /ShowAndSyncRenderWidgetForViewport\(\s*web_contents_\.get\(\),\s*guest_bounds,\s*visible,\s*wc_id_,\s*"native-view-sync"\)/)
})

test('mac split pane swaps retry missing native views without blurry force reinsert', () => {
  const macSync = sourceSection(
    electronWebContentsHolderMacSource,
    'void WebContentsHolder::SyncGuestNativeViewWithViewport()',
    'void WebContentsHolder::DetachGuestNativeViewFromWindow()',
  )
  const recovery = sourceSection(
    electronWebContentsHolderMacSource,
    'void WebContentsHolder::ScheduleNativeViewportRecoveryForVisibleViewport',
    'void WebContentsHolder::DetachGuestNativeViewFromWindow()',
  )

  assert.match(electronWebContentsHolderHeaderSource, /native_view_recovery_active_/)
  assert.match(
    electronWebContentsHolderHeaderSource,
    /void ScheduleNativeViewportRecoveryForVisibleViewport\(/,
  )
  assert.match(electronWebContentsHolderHeaderSource, /void RunNativeViewportRecoveryPass\(/)
  assert.match(macSync, /if \(!window_content_view \|\| !guest_native_view\)/)
  assert.match(macSync, /ScheduleNativeViewportRecoveryForVisibleViewport\(\s*"native-view-sync-missing-native-view"\)/)
  assert.match(recovery, /native_view_recovery_active_/)
  assert.match(recovery, /PostTask/)
  assert.match(recovery, /RunNativeViewportRecoveryPass/)
  assert.match(recovery, /ShowAndSyncRenderWidgetForViewport/)
  assert.match(recovery, /SyncGuestNativeViewWithViewport\(\)/)
  assert.match(recovery, /SyncSyntheticInputBoundsWithViewport\(\)/)
  assert.match(recovery, /PostDelayedTask/)
  assert.doesNotMatch(recovery, /displayIfNeeded/)
  assert.doesNotMatch(recovery, /force_reinsert_for_move/)
})

test('mac render widget host view publishes origin-only split pane moves', () => {
  const boundsChanged = sourceSection(
    electronRenderWidgetHostViewMacSource,
    'void RenderWidgetHostViewMac::OnBoundsInWindowChanged',
    'void RenderWidgetHostViewMac::OnWindowFrameInScreenChanged',
  )

  assert.match(boundsChanged, /const bool view_origin_changed =/)
  assert.match(boundsChanged, /view_bounds_in_window_dip_\.origin\(\) !=/)
  assert.match(boundsChanged, /view_size_changed \|\| view_origin_changed/)
  assert.match(boundsChanged, /UpdateScreenInfo\(\)/)
})
