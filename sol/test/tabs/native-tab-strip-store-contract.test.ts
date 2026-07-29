import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(repoRoot, '..')

function readRepoFile(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8')
}

function readWorkspaceFile(path: string): string {
  return readFileSync(resolve(workspaceRoot, path), 'utf8')
}

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`)
  return source.slice(start, end)
}

function sliceBetweenLast(source: string, startMarker: string, endMarker: string): string {
  const start = source.lastIndexOf(startMarker)
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`)
  return source.slice(start, end)
}

function countMatches(source: string, pattern: RegExp): number {
  return source.match(pattern)?.length ?? 0
}

function assertOrder(source: string, markers: string[], message: string): void {
  let previous = -1
  for (const marker of markers) {
    const index = source.indexOf(marker)
    assert.notEqual(index, -1, `${message}: missing ${marker}`)
    assert.ok(index > previous, `${message}: ${marker} is out of order`)
    previous = index
  }
}

function assertNoGenericTabGroupDetailsAvailableSource(header: string): void {
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupDisplayFallbackEntryFromAvailableSource/)
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupDisplayFallbackSourceKind/)
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupAvailableSource/)
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupAvailableSource/)
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupDetailsSourceData/)
  assert.doesNotMatch(header, /TabGroupDetailsAvailableSource/)
  assert.doesNotMatch(
    header,
    /TabGroupDetailsAvailableSourceKind|source_kind|supported_live_model_data|unsupported_live_owner_projection|unsupported_live_display_entry|preserved_empty_projection/,
  )
  assert.doesNotMatch(header, /ResolveTabGroupDetailsAvailableSource/)
  assert.doesNotMatch(header, /ProjectTabGroupDetailsFromAvailableSource/)
}

function assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header: string): void {
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupPreSidecarDisplayFallback/)
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupDisplayFallbackEntryFromPreSidecarFallback/)
  assert.doesNotMatch(
    header,
    /static UnsupportedLiveTabGroupDisplayFallbackEntry\s+UnsupportedLiveTabGroupDisplayFallbackEntryFromSidecarSnapshot/,
  )
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupDisplayDetailsProjection/)
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupDisplayDetailsProjectionFromDisplayFallbackEntry/)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupDisplayDetailsProjectionToDetails/)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupDetailsOwnerProjectionToDetails/)
  assert.doesNotMatch(header, /ProjectUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry/)
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupDetailsOwnerProjectionFromLiveHolder/)
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupDisplayFallbackEntryFromSidecarSnapshot/)
  assert.doesNotMatch(header, /ResolvePreSidecarUnsupportedLiveTabGroupDisplayFallback\(/)
  assert.doesNotMatch(header, /ResolvePreSidecarUnsupportedLiveTabGroupDisplayFallbackOrderIndex/)
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupDisplayFallbackEntryOrderIndex/)
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupDisplayFallbackEntry/)
}

function unsupportedLiveBranchFromBuildGroupDetails(buildGroupDetails: string): string {
  return sliceBetween(
    buildGroupDetails,
    'auto unsupported_live_owner_projection =',
    '\n  if (sidecar_snapshot) {',
  )
}

function unsupportedLiveSidecarDetailsProjectionFromBuildGroupDetails(buildGroupDetails: string): string {
  return sliceBetween(
    unsupportedLiveBranchFromBuildGroupDetails(buildGroupDetails),
    'if (sidecar_snapshot) {',
    '    } else {',
  )
}

function unsupportedLivePreSidecarDetailsProjectionFromBuildGroupDetails(buildGroupDetails: string): string {
  const unsupportedLiveBranch = unsupportedLiveBranchFromBuildGroupDetails(buildGroupDetails)
  const start = unsupportedLiveBranch.indexOf('} else {')
  assert.notEqual(start, -1, 'missing unsupported-live pre-sidecar details branch')
  return unsupportedLiveBranch.slice(start)
}

function assertUnsupportedLiveBaseDetailsProjection(projection: string): void {
  assert.match(projection, /ExtensionTabGroupDetails details/)
  assert.match(projection, /details\.group_id = group_id/)
  assert.match(projection, /details\.window_id = unsupported_live_owner_projection->window_id/)
  assert.match(
    projection,
    /details\.browser_context =[\s\S]*unsupported_live_owner_projection->browser_context/,
  )
  assert.match(projection, /details\.metadata_json = metadata_json/)
  assert.doesNotMatch(projection, /std::nullopt/)
  assert.doesNotMatch(
    projection,
    /UnsupportedLiveTabGroupDisplayFallbackEntry|unsupported_live_display_entry|sidecar_display_entry|pre_sidecar_display_entry/,
  )
  assert.doesNotMatch(
    projection,
    /ProjectUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry|UnsupportedLiveTabGroupDisplayDetailsProjection|UnsupportedLiveTabGroupDisplayDetailsProjectionFromDisplayFallbackEntry|ApplyUnsupportedLiveTabGroupDisplayDetailsProjectionToDetails|ApplyUnsupportedLiveTabGroupDetailsOwnerProjectionToDetails/,
  )
  assert.doesNotMatch(projection, /display_entry\.|owner_projection\./)
  assert.doesNotMatch(
    projection,
    /UnsupportedLiveTabGroupDetailsOwnerProjectionFromLiveHolder|if \(!owner_projection\)|live_holder|web_contents\(\)->GetBrowserContext|WebContentsHolder\* live_holder/,
  )
  assert.doesNotMatch(
    projection,
    /ResolveUnsupportedLiveTabGroupDisplayFallbackEntryOrderIndex|extension_window_id|preserved_empty_|removed_event_/,
  )
}

function assertUnsupportedLiveSidecarDetailsProjection(projection: string): void {
  assert.match(projection, /TabGroupSidecarHasUnsupportedLiveDisplayRecord\(\*sidecar_snapshot\)/)
  assert.match(projection, /sidecar_snapshot->unsupported_live_display_order_index/)
  assert.match(
    projection,
    /details\.collapsed =[\s\S]*sidecar_snapshot->unsupported_live_display_collapsed\.value_or\(\s*false\)/,
  )
  assert.match(
    projection,
    /details\.color =[\s\S]*sidecar_snapshot->unsupported_live_display_color\.value_or\("grey"\)/,
  )
  assert.match(projection, /details\.title = sidecar_snapshot->unsupported_live_display_title/)
  assert.match(
    projection,
    /details\.index =[\s\S]*sidecar_snapshot->unsupported_live_display_order_index\.value_or\(-1\)/,
  )
  assert.match(projection, /return details/)
  assert.doesNotMatch(
    projection,
    /UnsupportedLiveTabGroupDisplayFallbackEntry|unsupported_live_display_entry|sidecar_display_entry|pre_sidecar_display_entry/,
  )
  assert.doesNotMatch(
    projection,
    /ResolveUnsupportedLiveTabGroupDisplayFallbackEntryFromSidecarSnapshot|return display_entry|metadata_json|owner_projection|preserved_empty_|removed_event_|live_holder|web_contents\(\)->GetBrowserContext|extension_window_id/,
  )
}

function assertUnsupportedLivePreSidecarDetailsProjection(projection: string): void {
  assert.match(projection, /details\.collapsed = false/)
  assert.match(projection, /details\.color = "grey"/)
  assert.match(projection, /details\.index = FirstTabOrderIndexForGroup\(group_id\)\.value_or\(-1\)/)
  assert.match(projection, /return details/)
  assert.doesNotMatch(
    projection,
    /UnsupportedLiveTabGroupDisplayFallbackEntry|unsupported_live_display_entry|sidecar_display_entry|pre_sidecar_display_entry/,
  )
  assert.doesNotMatch(
    projection,
    /sidecar_snapshot|unsupported_live_display_|metadata_json|preserved_empty_|removed_event_|title =/,
  )
  assert.doesNotMatch(
    projection,
    /ResolveUnsupportedLiveTabGroupDisplayFallbackEntryOrderIndex|extension_window_id/,
  )
}

function assertUnsupportedLiveOwnerProjectionResolver(resolver: string): void {
  assert.match(resolver, /if \(group_id < 0\)\s*return std::nullopt/)
  assert.match(resolver, /!HolderIsLive\(holder\.get\(\)\) \|\|\s*holder->group_id\(\) != group_id/)
  assert.match(resolver, /UnsupportedLiveTabGroupDetailsOwnerProjection owner_projection/)
  assert.match(resolver, /owner_projection\.window_id = holder->extension_window_id\(\)/)
  assert.match(
    resolver,
    /owner_projection\.browser_context =[\s\S]*holder->web_contents\(\)->GetBrowserContext\(\)/,
  )
  assert.match(resolver, /if \(!owner_projection\.browser_context\)\s*continue/)
  assert.match(resolver, /return owner_projection/)
  assert.doesNotMatch(
    resolver,
    /IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate|UnsupportedLiveTabGroupDetailsOwnerProjectionFromLiveHolder|if \(!owner_projection\)|return \*owner_projection|details->|display_entry|metadata_json|collapsed|color|title|index|sidecar|preserved_empty_|removed_event_|StageUnsupported|unsupported_live_display_|TabGroupHasSupportedModelHost|source\.live_holder/,
  )
}

function preservedEmptyDetailsProjectionFromBuildGroupDetails(buildGroupDetails: string): string {
  return sliceBetween(
    buildGroupDetails,
    'if (sidecar_snapshot) {\n    if (!TabGroupSidecarHasPreservedEmptyRecord',
    '\n  }\n\n  return std::nullopt;',
  )
}

function assertPreservedEmptyDetailsProjection(projection: string): void {
  assert.match(
    projection,
    /if \(!TabGroupSidecarHasPreservedEmptyRecord\(\*sidecar_snapshot\)\)\s*return std::nullopt/,
  )
  assert.match(projection, /ExtensionTabGroupDetails details/)
  assert.match(projection, /details\.group_id = group_id/)
  assert.match(projection, /details\.window_id = sidecar_snapshot->preserved_empty_window_id/)
  assert.match(projection, /details\.browser_context = sidecar_snapshot->preserved_empty_browser_context/)
  assert.match(projection, /if \(!details\.browser_context\)\s*return std::nullopt/)
  assert.match(
    projection,
    /details\.collapsed =[\s\S]*sidecar_snapshot->preserved_empty_collapsed\.value_or\(false\)/,
  )
  assert.match(projection, /details\.color = sidecar_snapshot->preserved_empty_color\.value_or\("grey"\)/)
  assert.match(projection, /details\.title = sidecar_snapshot->preserved_empty_title/)
  assert.match(projection, /details\.index = sidecar_snapshot->preserved_empty_order_index\.value_or\(-1\)/)
  assert.match(projection, /details\.metadata_json = metadata_json/)
  assert.match(projection, /return details/)
  assert.doesNotMatch(
    projection,
    /PreservedEmptyTabGroupDetailsProjection|ResolvePreservedEmptyTabGroupDetailsProjectionFromSidecarSnapshot|BuildPreservedEmptyTabGroupDetailsFromProjection|BuildPreservedEmptyTabGroupDetailsFromSidecar|FirstTabOrderIndexForGroup|unsupported_live_display_|removed_event_/,
  )
}

function assertInlineTabGroupDetailsSourceOrder(buildGroupDetails: string): void {
  assert.match(
    buildGroupDetails,
    /const std::string metadata_json =\s*TabGroupSidecarMetadataJsonOrEmpty\(sidecar_snapshot\)/,
  )
  assert.match(buildGroupDetails, /auto supported_model_data = ResolveSupportedLiveTabGroupModelData\(group_id\)/)
  assert.match(
    buildGroupDetails,
    /supported_model_data && supported_model_data->live_holder &&[\s\S]*supported_model_data->visual_data[\s\S]*ProjectSupportedLiveTabGroupDetailsFromResolvedModelData\(\s*group_id,\s*supported_model_data->live_holder,\s*\*supported_model_data->visual_data,\s*supported_model_data->model_index,\s*\/\*metadata_json=\*\/metadata_json\)/,
  )
  assert.match(
    buildGroupDetails,
    /auto unsupported_live_owner_projection =[\s\S]*ResolveUnsupportedLiveTabGroupDetailsOwnerProjection\(group_id\)/,
  )
  assertUnsupportedLiveBaseDetailsProjection(
    unsupportedLiveBranchFromBuildGroupDetails(buildGroupDetails),
  )
  assert.match(
    buildGroupDetails,
    /if \(unsupported_live_owner_projection\)[\s\S]*ExtensionTabGroupDetails details/,
  )
  assert.match(
    buildGroupDetails,
    /else[\s\S]*details\.collapsed = false[\s\S]*details\.color = "grey"[\s\S]*details\.index = FirstTabOrderIndexForGroup\(group_id\)\.value_or\(-1\)[\s\S]*return details/,
  )
  assertUnsupportedLiveSidecarDetailsProjection(
    unsupportedLiveSidecarDetailsProjectionFromBuildGroupDetails(
      buildGroupDetails,
    ),
  )
  assertUnsupportedLivePreSidecarDetailsProjection(
    unsupportedLivePreSidecarDetailsProjectionFromBuildGroupDetails(
      buildGroupDetails,
    ),
  )
  assertPreservedEmptyDetailsProjection(
    preservedEmptyDetailsProjectionFromBuildGroupDetails(buildGroupDetails),
  )
  assert.ok(
    buildGroupDetails.indexOf('ResolveSupportedLiveTabGroupModelData') <
      buildGroupDetails.indexOf('ResolveUnsupportedLiveTabGroupDetailsOwnerProjection') &&
      buildGroupDetails.indexOf('ResolveUnsupportedLiveTabGroupDetailsOwnerProjection') <
        buildGroupDetails.indexOf('TabGroupSidecarHasPreservedEmptyRecord'),
    'BuildTabGroupDetails should preserve supported, unsupported, preserved-empty source order',
  )
  assert.doesNotMatch(
    buildGroupDetails,
    /available_source|TabGroupDetailsAvailableSource|ProjectTabGroupDetailsFromAvailableSource|ProjectUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry|BuildSupportedLiveTabGroupDetailsFromAvailableModel|ResolveUnsupportedLiveTabGroupAvailableSource|BuildPreservedEmptyTabGroupDetailsFromAvailableSidecar|BuildPreservedEmptyTabGroupDetailsFromProjection|BuildUnsupportedLiveTabGroupDetailsFromAvailableFallback|BuildUnsupportedLiveTabGroupDetailsFromSidecarSnapshot|BuildUnsupportedLiveTabGroupDetailsFromPreSidecarDisplayFallback|DefaultUnsupportedLiveTabGroupPreSidecarDisplayFallbackEntry|UnsupportedLiveTabGroupPreSidecarDisplayFallback|UnsupportedLiveTabGroupDisplayFallbackEntry|unsupported_live_display_entry|sidecar_display_entry|pre_sidecar_display_entry|ResolveUnsupportedLiveTabGroupDisplayFallbackEntryFromSidecarSnapshot|ResolvePreSidecarUnsupportedLiveTabGroupDisplayFallback\(|ResolvePreSidecarUnsupportedLiveTabGroupDisplayFallbackOrderIndex|ResolveUnsupportedLiveTabGroupDisplayFallbackEntryOrderIndex|FirstUnsupportedLiveTabGroupDisplayFallbackHolder|FirstLiveHolderForLegacyOrStaleTabGroupFallback|ResolveUnsupportedLiveTabGroupDisplayFallbackHolder|CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder|HolderIsLive\(holder\.get\(\)\)|TabGroupHasSupportedModelHost|WebContentsHolder\* live_holder = nullptr|std::string\(\)/,
  )
}

test('fork exposes the chrome-tuple tab-strip store with useSyncExternalStore semantics', () => {
  const source = readWorkspaceFile('electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts')

  assert.match(source, /export interface WebContentsTabStripSnapshot \{/)
  assert.match(source, /const tabStripStoreListeners = new Set<\(\) => void>\(\)/)
  assert.match(source, /get tabStripStore\(\)/)

  const update = sliceBetween(
    source,
    'function updateTabStripStore',
    'const tabStripStore = {',
  )
  // Monotonic ordering: stale revisions never regress the store.
  assert.match(update, /if \(next\.revision < previous\.revision\) return/)
  // null incoming active means "unknown", never "first tab"; a departed
  // active resolves to null rather than an arbitrary id.
  assert.match(update, /const candidateActive = next\.activeTabId \?\? previous\.activeTabId/)
  assert.doesNotMatch(update, /ids\[0\]/)
  // Snapshot reference stays stable unless the tuple changed.
  assert.match(update, /tabStripSnapshot = \{/)

  // The store is fed from both ordered funnels: listener dispatch and
  // snapshot emission.
  const dispatch = sliceBetween(
    source,
    'function dispatchCurrentWindowWebContentsListeners',
    'function makeCurrentWindowChangedDetails',
  )
  assert.match(dispatch, /updateTabStripStore\(\{/)
  const emit = sliceBetween(
    source,
    'function emitCurrentWindowSnapshot',
    'function clearDeferredCurrentWindowSnapshot',
  )
  assert.match(emit, /updateTabStripStoreFromSnapshot\(snapshot\)/)

  // Synchronous transaction replies are also authoritative TabStripModel
  // snapshots. The store must publish them before Sol reads it to render the
  // drop commit frame.
  const transaction = sliceBetween(
    source,
    '  applyTabTransaction(transaction: WebContentsTabTransaction): WebContentsTabTransactionResult {',
    '  getTabLayout(anchor?: WebContentsRef): WebContentsTabLayoutState {',
  )
  assert.match(transaction, /const snapshot = createCurrentWindowSnapshot\(anchor, \{ cause \}\)/)
  assert.match(transaction, /updateTabStripStoreFromSnapshot\(snapshot\)/)
})

test('sol declares the tab-strip store on the webContents namespace', () => {
  const source = readRepoFile('src/renderer/global.d.ts')
  assert.match(source, /readonly tabStripStore: \{/)
  assert.match(source, /getSnapshot\(\): \{/)
  assert.match(source, /activeTabId: number \| null/)
})

test('fork current-window active snapshots read native selection before holder highlight fallback', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const currentActive = sliceBetween(
    holder,
    'int32_t WebContentsHolder::CurrentWindowActiveWcIdForEmbedder',
    'void WebContentsHolder::EnsureHighlightedForEmbedder',
  )
  const detailsBuilder = sliceBetween(
    holder,
    'BuildExtensionTabDetailsForEmbedderOrder',
    'constexpr uint64_t kElectronNativeTabGroupTokenHighForParity',
  )
  const parity = sliceBetween(
    holder,
    'std::string WebContentsHolder::GetNativeTabModelParityJsonForEmbedder',
    'std::vector<WebContentsHolder::ExtensionTabDetails>\nWebContentsHolder::GetSurfaceHostedExtensionTabDetailsForEmbedder',
  )

  assert.match(currentActive, /GetTabStripSelectionSnapshotForEmbedder/)
  assert.match(currentActive, /selection_snapshot->active_wc_id/)
  assert.match(currentActive, /FallbackCurrentWindowActiveWcIdForEmbedder\(embedder\)/)
  assert.doesNotMatch(currentActive, /highlighted\(\)/)
  assert.match(detailsBuilder, /prefer_model_selection/)
  assert.match(detailsBuilder, /GetTabStripSelectionSnapshotForEmbedder/)
  assert.match(
    parity,
    /\/\*prefer_model_selection=\*\/tab_strip_model_authoritative/,
  )
  assert.match(parity, /\? CurrentWindowActiveWcIdForEmbedder\(embedder\)/)
  assert.match(parity, /: FallbackCurrentWindowActiveWcIdForEmbedder\(embedder\)/)
})

test('native tab-group deletion publishes the final ungrouped window snapshot', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const deletion = sliceBetween(
    holder,
    'bool WebContentsHolder::DeleteTabGroup(',
    '// static\ncontent::WebContents* WebContentsHolder::EmbedderForExtensionWindowId',
  )

  const nativeBranch = sliceBetween(
    deletion,
    'tab_strip_model->RemoveFromGroup(model_indices);',
    'if (embedders.empty())',
  )
  assert.match(nativeBranch, /NotifyCurrentWindowWebContentsChanged\(embedder\)/)
})

test('fork native transfers preserve supported selection from TabStripModel, not holder highlight', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const transfer = sliceBetween(
    holder,
    'bool TryTransferHolderTabWithTabStripModel(\n    WebContentsHolder* holder,\n    content::WebContents* target_embedder,\n    int32_t to_index,\n    bool pinned,\n    bool highlighted,\n    ModelHolderTransferResult* result) {',
    '// static\nbool WebContentsHolder::MoveToIndexWithTabStripModel',
  )
  const groupMove = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroupToEmbedder',
    'bool WebContentsHolder::GetBrowserTabState',
  )
  const nativeGroupMove = sliceBetween(
    groupMove,
    'std::vector<int> source_indices',
    'std::vector<int> target_group_indices',
  )

  assert.match(transfer, /bool insert_highlighted = highlighted/)
  assert.match(transfer, /insert_highlighted = source_model->IsTabSelected\(source_index\)/)
  assert.match(transfer, /InsertHolderTabIntoModel\([\s\S]*insert_highlighted/)
  assert.doesNotMatch(transfer, /holder->highlighted\(\)/)

  assert.match(nativeGroupMove, /std::set<int32_t> model_selected_group_wc_ids/)
  assert.match(nativeGroupMove, /source_model->IsTabSelected\(index\)/)
  assert.match(nativeGroupMove, /model_selected_group_wc_ids\.contains\(wc_id\)/)
  assert.doesNotMatch(nativeGroupMove, /holder->highlighted\(\)/)
})

test('fork supported selection side effects mirror native highlight without holder-first activation', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const activation = sliceBetween(
    holder,
    'bool WebContentsHolder::ActivateWithTabStripModel',
    'bool WebContentsHolder::SetSelectionWithTabStripModel',
  )
  const selection = sliceBetween(
    holder,
    'bool WebContentsHolder::SetSelectionWithTabStripModel',
    'std::vector<int32_t>& WebContentsHolder::ReconcileTabOrderForEmbedder',
  )
  const sideEffects = sliceBetween(
    holder,
    'bool WebContentsHolder::ApplyTabStripModelSelectionSideEffects',
    'void WebContentsHolder::SetGroupId',
  )

  assert.match(
    activation,
    /ApplyTabStripModelSelectionSideEffects\(\s*selected,\s*selection_snapshot->active_wc_id == candidate_wc_id\)/,
  )
  assert.match(
    selection,
    /ApplyTabStripModelSelectionSideEffects\(\s*selected,\s*selection_snapshot->active_wc_id == candidate_wc_id\)/,
  )
  assert.match(activation, /GetSupportedTabStripModelForEmbedder\(\s*embedder\)/)
  assert.match(selection, /GetSupportedTabStripModelForEmbedder\(\s*embedder\)/)
  assert.match(activation, /GetTabStripSelectionSnapshotForEmbedder\(embedder\)/)
  assert.match(selection, /GetTabStripSelectionSnapshotForEmbedder\(embedder\)/)
  assert.match(activation, /selection_snapshot->active_wc_id != wc_id/)
  assert.match(selection, /selection_snapshot->active_wc_id != active_wc_id/)
  assert.match(selection, /selection_snapshot->selected_wc_ids != selected_wc_ids/)
  assert.doesNotMatch(activation, /SetHighlighted\(selected\)/)
  assert.doesNotMatch(selection, /SetHighlighted\(selected\)/)
  assert.doesNotMatch(activation, /highlighted_ != selected/)
  assert.doesNotMatch(selection, /highlighted_ != selected/)

  assert.match(sideEffects, /needs_attention_ = false/)
  assert.match(sideEffects, /SetIsActiveTab\([^;]*selected/s)
  assert.match(sideEffects, /FocusTabLayoutForEmbedder/)
  assert.match(sideEffects, /CancelBackgroundFreeze/)
  assert.match(sideEffects, /UpdateVisibleUnfocusedPriorityBudget/)
  assert.match(sideEffects, /PushBrowserTabState\(\)/)
  assert.match(sideEffects, /bool state_changed = highlighted_ != selected/)
  assert.match(sideEffects, /highlighted_ = selected/)
  assert.doesNotMatch(sideEffects, /SetHighlighted\(selected\)/)
})

test('fork deferred newtab loads use native tab strip selection for highlighted gate', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const selectionGate = sliceBetween(
    holder,
    'bool IsHolderSelectedForDeferredLoad',
    'int AddTypesForHolderInsertion',
  )
  const schedule = sliceBetween(
    holder,
    'bool WebContentsHolder::ScheduleDeferredLoad',
    'void WebContentsHolder::CancelDeferredLoad',
  )
  const run = sliceBetween(
    holder,
    'void WebContentsHolder::RunDeferredLoad',
    'void WebContentsHolder::Navigate',
  )

  assert.match(selectionGate, /GetTabStripSelectionSnapshotForEmbedder/)
  assert.match(selectionGate, /selection_snapshot->active_wc_id == holder->wc_id\(\)/)
  assert.match(selectionGate, /selection_snapshot->selected_wc_ids\.contains\(holder->wc_id\(\)\)/)
  assert.match(selectionGate, /return holder->highlighted\(\);/)
  assert.match(schedule, /IsHolderSelectedForDeferredLoad\(this\)/)
  assert.match(run, /only_if_highlighted && !IsHolderSelectedForDeferredLoad\(this\)/)
  assert.doesNotMatch(schedule, /highlighted_/)
  assert.doesNotMatch(run, /highlighted_/)
})

test('fork native model mirrors selection side effects separately from holder fallback writes', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const mirror = sliceBetween(
    holder,
    'bool MirrorTabStripModelStateToHolders(\n    content::WebContents* embedder,\n    TabStripModel* tab_strip_model,\n    TabStripModelSelectionMirrorMode selection_mirror_mode,\n    std::set<int32_t>* affected_group_ids,\n    std::vector<int32_t>* model_order) {',
    'bool MirrorTabStripModelGroupStateToHolders(',
  )
  const groupMirror = sliceBetween(
    holder,
    'bool MirrorTabStripModelGroupStateToHolders(',
    'bool TryTransferHolderTabWithTabStripModel(',
  )
  const transfer = sliceBetween(
    holder,
    'bool TryTransferHolderTabWithTabStripModel(\n    WebContentsHolder* holder,\n    content::WebContents* target_embedder,\n    int32_t to_index,\n    bool pinned,\n    bool highlighted,\n    ModelHolderTransferResult* result) {',
    '// static\nbool WebContentsHolder::MoveToIndexWithTabStripModel',
  )
  const groupTransfer = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroupToEmbedder',
    'bool WebContentsHolder::GetBrowserTabState',
  )
  const destroy = sliceBetween(
    holder,
    'void WebContentsHolder::DestroyImpl',
    'void WebContentsHolder::FinishDeferredGuestTeardown',
  )
  const liveRestoreClose = sliceBetween(
    holder,
    'bool WebContentsHolder::StashForLiveRestoreClose',
    'void WebContentsHolder::ResolveCloseRequest',
  )
  const sideEffectsCase = sliceBetween(
    mirror,
    'case TabStripModelSelectionMirrorMode::kApplySideEffectsOnly:',
    'case TabStripModelSelectionMirrorMode::kApplySideEffectsDeferred:',
  )
  const deferredSideEffectsCase = sliceBetween(
    mirror,
    'case TabStripModelSelectionMirrorMode::kApplySideEffectsDeferred:',
    'case TabStripModelSelectionMirrorMode::kWriteHolderFallback:',
  )
  const fallbackCase = mirror.slice(
    mirror.indexOf(
      'case TabStripModelSelectionMirrorMode::kWriteHolderFallback:',
    ),
  )

  assert.match(holder, /enum class TabStripModelSelectionMirrorMode/)
  assert.doesNotMatch(holder, /\/\*mirror_selection=\*\/true/)
  assert.match(
    mirror,
    /selection_mirror_mode != TabStripModelSelectionMirrorMode::kSkipSelection/,
  )
  assert.match(
    sideEffectsCase,
    /ApplyTabStripModelSelectionSideEffects\(\s*state\.highlighted,\s*state\.active\)/,
  )
  assert.doesNotMatch(sideEffectsCase, /SetHighlighted/)
  assert.match(
    deferredSideEffectsCase,
    /ApplyTabStripModelSelectionStateDeferred\(\s*state\.highlighted,\s*state\.active\)/,
  )
  assert.doesNotMatch(deferredSideEffectsCase, /ApplyTabStripModelSelectionSideEffects/)
  assert.match(fallbackCase, /SetHighlighted\(state\.highlighted\)/)
  assert.match(groupMirror, /TabStripModelSelectionMirrorMode::kSkipSelection/)

  const sideEffectsOnly = /TabStripModelSelectionMirrorMode::\s*kApplySideEffectsOnly/g
  const deferredSideEffects = /TabStripModelSelectionMirrorMode::\s*kApplySideEffectsDeferred/g
  assert.equal(countMatches(transfer, sideEffectsOnly), 2)
  assert.equal(countMatches(groupTransfer, sideEffectsOnly), 2)
  assert.equal(countMatches(destroy, sideEffectsOnly), 1)
  assert.equal(countMatches(liveRestoreClose, sideEffectsOnly), 1)
  assert.equal(countMatches(destroy, deferredSideEffects), 1)
  assert.equal(countMatches(liveRestoreClose, deferredSideEffects), 1)
})

test('fork supported native mirrors do not refresh holder order fallback', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const mirror = sliceBetween(
    holder,
    'bool MirrorTabStripModelStateToHolders(\n    content::WebContents* embedder,\n    TabStripModel* tab_strip_model,\n    TabStripModelSelectionMirrorMode selection_mirror_mode,\n    std::set<int32_t>* affected_group_ids,\n    std::vector<int32_t>* model_order) {',
    'bool MirrorTabStripModelGroupStateToHolders(',
  )
  const pinBridge = sliceBetween(
    holder,
    'void WebContentsHolder::ApplyTabStripModelPinnedState(bool pinned)',
    'void WebContentsHolder::SetPinnedInternal',
  )
  const setPinned = sliceBetween(
    holder,
    'void WebContentsHolder::SetPinned(bool pinned)',
    'void WebContentsHolder::SetHighlighted',
  )
  const destroy = sliceBetween(
    holder,
    'void WebContentsHolder::DestroyImpl',
    'void WebContentsHolder::FinishDeferredGuestTeardown',
  )
  const adopt = sliceBetween(
    holder,
    'bool WebContentsHolder::AdoptIntoEmbedder',
    'bool WebContentsHolder::PromoteDetachedIntoEmbedder',
  )
  const promoteOne = sliceBetween(
    holder,
    'bool WebContentsHolder::PromoteDetachedIntoEmbedder',
    'bool WebContentsHolder::PromoteDetachedManyIntoEmbedder',
  )
  const promoteMany = sliceBetween(
    holder,
    'bool WebContentsHolder::PromoteDetachedManyIntoEmbedder',
    'bool WebContentsHolder::GroupTabs',
  )
  const groupTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::GroupTabs',
    'bool WebContentsHolder::CreateEmptyTabGroup',
  )
  const ungroupTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::UngroupTabs',
    'bool WebContentsHolder::UpdateTabGroup',
  )
  const moveGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroup(',
    'bool WebContentsHolder::DeleteTabGroup',
  )
  const deleteGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::DeleteTabGroup',
    'content::WebContents* WebContentsHolder::EmbedderForExtensionWindowId',
  )
  const groupTransfer = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroupToEmbedder',
    'bool WebContentsHolder::GetBrowserTabState',
  )
  const liveRestoreClose = sliceBetween(
    holder,
    'bool WebContentsHolder::StashForLiveRestoreClose',
    'void WebContentsHolder::ResolveCloseRequest',
  )

  assert.match(mirror, /ApplyTabStripModelPinnedState\(state\.pinned\)/)
  assert.doesNotMatch(mirror, /SetPinned\(state\.pinned\)/)
  assert.match(
    pinBridge,
    /SetPinnedInternal\(pinned,\s*\/\*sync_order_fallback=\*\/false\)/,
  )
  assert.doesNotMatch(pinBridge, /TabOrderByEmbedder/)
  assert.match(
    setPinned,
    /SetPinnedInternal\(pinned,\s*\/\*sync_order_fallback=\*\/true\)/,
  )
  assert.match(setPinned, /if \(sync_order_fallback\)/)
  assert.match(
    setPinned,
    /WriteTabOrderFallbackFromTabStripModelForEmbedder\(embedder\)/,
  )
  assert.doesNotMatch(setPinned, /TabOrderByEmbedder\(\)\[embedder\]\s*=/)

  assert.match(
    destroy,
    /if \(model_order\.empty\(\)\)\s*TabOrderByEmbedder\(\)\.erase\(old_embedder\)/,
  )
  assert.match(
    liveRestoreClose,
    /if \(model_order\.empty\(\)\)\s*TabOrderByEmbedder\(\)\.erase\(old_embedder\)/,
  )
  assert.match(
    adopt,
    /if \(model_transfer\.source_order\.empty\(\)\)\s*TabOrderByEmbedder\(\)\.erase\(model_transfer\.source_embedder\)/,
  )
  assert.match(
    groupTransfer,
    /if \(source_order\.empty\(\)\)\s*TabOrderByEmbedder\(\)\.erase\(source_embedder\)/,
  )

  const nonEmptyOrderWrites = [
    destroy,
    adopt,
    promoteOne,
    promoteMany,
    groupTabs,
    ungroupTabs,
    moveGroup,
    deleteGroup,
    groupTransfer,
    liveRestoreClose,
  ].join('\n')

  assert.doesNotMatch(
    nonEmptyOrderWrites,
    /TabOrderByEmbedder\(\)\[[^\]]+\]\s*=\s*(?:std::move\()?model_order/,
  )
  assert.doesNotMatch(
    nonEmptyOrderWrites,
    /TabOrderByEmbedder\(\)\[[^\]]+\]\s*=\s*(?:std::move\()?model_transfer\.(?:source_order|target_order)/,
  )
  assert.doesNotMatch(
    nonEmptyOrderWrites,
    /TabOrderByEmbedder\(\)\[[^\]]+\]\s*=\s*(?:std::move\()?target_order/,
  )
  assert.doesNotMatch(
    nonEmptyOrderWrites,
    /TabOrderByEmbedder\(\)\[[^\]]+\]\s*=\s*final_target_order/,
  )
  assert.doesNotMatch(
    moveGroup,
    /auto& updated_order = TabOrderByEmbedder\(\)\[embedder\]/,
  )
  assert.match(
    moveGroup,
    /std::vector<int32_t> updated_order = std::move\(model_order\)/,
  )
})

test('fork legacy holder-order writes are centralized outside authoritative reads', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const fallbackWriter = sliceBetween(
    holder,
    'std::vector<int32_t>* WebContentsHolder::WriteTabOrderFallbackForEmbedder',
    'std::vector<int32_t>*\nWebContentsHolder::WriteTabOrderFallbackFromTabStripModelForEmbedder',
  )
  const modelFallbackWriter = sliceBetween(
    holder,
    'std::vector<int32_t>*\nWebContentsHolder::WriteTabOrderFallbackFromTabStripModelForEmbedder',
    'std::map<int32_t, WebContentsHolder::TabGroupSidecarEntry>&\nWebContentsHolder::TabGroupSidecarById',
  )
  const restore = sliceBetween(
    holder,
    'WebContentsHolder::RestoreWindowSession(',
    'WebContentsHolder::ExtensionTabDetails BuildExtensionTabDetailsForHolder',
  )
  const moveWithModel = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveToIndexWithTabStripModel',
    'bool WebContentsHolder::SetPinnedWithTabStripModel',
  )
  const pinWithModel = sliceBetween(
    holder,
    'bool WebContentsHolder::SetPinnedWithTabStripModel',
    'bool WebContentsHolder::ActivateWithTabStripModel',
  )
  const setPinnedInternal = sliceBetween(
    holder,
    'void WebContentsHolder::SetPinnedInternal',
    'void WebContentsHolder::SetHighlighted',
  )

  assert.match(
    fallbackWriter,
    /auto& stored_order = TabOrderByEmbedder\(\)\[embedder\]/,
  )
  assert.match(fallbackWriter, /stored_order = std::move\(order\)/)
  assert.match(
    modelFallbackWriter,
    /ComputeTabStripModelOrderForEmbedder\(embedder\)/,
  )
  assert.match(
    modelFallbackWriter,
    /WriteTabOrderFallbackForEmbedder\(embedder,\s*std::move\(\*model_order\)\)/,
  )
  assert.equal(
    countMatches(holder, /TabOrderByEmbedder\(\)\[[^\]]+\]\s*=/g),
    0,
  )

  assert.doesNotMatch(
    restore,
    /WriteTabOrderFallbackForEmbedder\(\s*embedder,\s*std::move\(model_transfer\.target_order\)\)/,
  )
  assert.match(
    moveWithModel,
    /MirrorTabStripModelStateToHolders\(/,
  )
  assert.doesNotMatch(
    moveWithModel,
    /WriteTabOrderFallbackForEmbedder\(\s*embedder,\s*std::move\(model_order_after_move\)\)/,
  )
  assert.match(
    pinWithModel,
    /tab_strip_model->SetTabPinned\(from_index, pinned\)/,
  )
  assert.match(
    pinWithModel,
    /MirrorTabStripModelStateToHolders\(/,
  )
  assert.doesNotMatch(
    pinWithModel,
    /WriteTabOrderFallbackForEmbedder\(\s*embedder,\s*std::move\(model_order_after_pin\)\)/,
  )
  assert.match(
    setPinnedInternal,
    /WriteTabOrderFallbackFromTabStripModelForEmbedder\(embedder\)/,
  )
  assert.doesNotMatch(restore, /TabOrderByEmbedder\(\)\[embedder\]\s*=/)
  assert.doesNotMatch(
    moveWithModel,
    /TabOrderByEmbedder\(\)\[embedder\]\s*=/,
  )
  assert.doesNotMatch(
    pinWithModel,
    /TabOrderByEmbedder\(\)\[embedder\]\s*=/,
  )
  assert.doesNotMatch(
    setPinnedInternal,
    /TabOrderByEmbedder\(\)\[embedder\]\s*=/,
  )
})

test('registered Electron browser windows use TabStripModel as the sole tab-order authority', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const browser = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/browser_window/electron_browser_window_interface.cc',
  )
  const browserHeader = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/browser_window/electron_browser_window_interface.h',
  )
  const controller = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/extensions/electron_extension_window_controller.cc',
  )

  const getIds = sliceBetween(
    holder,
    'std::vector<int32_t> WebContentsHolder::GetIdsForEmbedder(',
    'std::vector<WebContentsHolder::ExtensionTabDetails>',
  )
  assertOrder(
    getIds,
    [
      'GetBrowserWindowInterfaceForEmbedder(embedder)',
      'IsElectronBrowserWindowTabStripModelAuthoritative(',
      'ComputeTabStripModelOrderForEmbedder(embedder)',
      'return *model_order;',
      'refusing holder-order fallback',
      'return {};',
      'return ComputeTabOrderForEmbedder(embedder);',
    ],
    'authoritative order read fails closed before the legacy bootstrap branch',
  )

  const modelOrder = sliceBetween(
    holder,
    'std::optional<std::vector<int32_t>> ComputeTabStripModelOrderForEmbedder(\n    content::WebContents* embedder) {',
    'BrowserWindowInterface* GetBrowserWindowInterfaceForEmbedder',
  )
  assert.doesNotMatch(modelOrder, /CountLiveTabsForEmbedder\(embedder\)/)
  const parity = sliceBetween(
    holder,
    'std::string WebContentsHolder::GetNativeTabModelParityJsonForEmbedder',
    'std::vector<WebContentsHolder::ExtensionTabDetails>\nWebContentsHolder::GetSurfaceHostedExtensionTabDetailsForEmbedder',
  )
  assert.match(parity, /CountLiveTabsForEmbedder\(embedder\)/)
  assert.match(parity, /"native-tab-model-count-mismatch"/)

  const initializeAuthority = sliceBetween(
    browser,
    'void ElectronBrowserWindowInterface::InitializeHolderTabStripModelAuthority()',
    'void ElectronBrowserWindowInterface::SyncShadowTabStripModel()',
  )
  assertOrder(
    initializeAuthority,
    ['SyncShadowTabStripModel();', 'holder_tab_strip_model_authoritative_ = true;'],
    'one-time holder bootstrap precedes the permanent native authority flip',
  )

  const syncModel = sliceBetween(
    browser,
    'void ElectronBrowserWindowInterface::SyncShadowTabStripModel()',
    'void ElectronBrowserWindowInterface::ClearShadowTabStripModel()',
  )
  assert.match(
    syncModel,
    /if \(!tab_strip_model_ \|\| holder_tab_strip_model_authoritative_ \|\|\s*syncing_shadow_tab_strip_model_\)/,
  )
  const getModel = sliceBetween(
    browser,
    'TabStripModel* ElectronBrowserWindowInterface::GetTabStripModel()',
    'const TabStripModel* ElectronBrowserWindowInterface::GetTabStripModel() const',
  )
  assert.doesNotMatch(getModel, /SyncShadowTabStripModel/)

  const controllerConstructor = sliceBetween(
    controller,
    'ElectronExtensionWindowController::ElectronExtensionWindowController(',
    'ElectronExtensionWindowController::~ElectronExtensionWindowController()',
  )
  assertOrder(
    controllerConstructor,
    [
      'AddExtensionWindow(this);',
      'InitializeElectronBrowserWindowTabStripModelAuthority(',
    ],
    'window registration makes bootstrap enumeration available before authority flips',
  )
  assert.match(
    browserHeader,
    /void InitializeElectronBrowserWindowTabStripModelAuthority\(/,
  )
  assert.match(
    browserHeader,
    /bool IsElectronBrowserWindowTabStripModelAuthoritative\(/,
  )

  const create = sliceBetween(
    holder,
    'int32_t WebContentsHolder::Create(',
    'WebContentsHolder::CreateDisplayMediaStreamUI(',
  )
  assert.match(
    create,
    /if \(authoritative_tab_strip_model\) \{[\s\S]*InsertHolderTabIntoModel\([\s\S]*MirrorTabStripModelStateToHolders\(/,
  )
  assert.match(
    create,
    /\} else \{\s*auto& order = ReconcileTabOrderForEmbedder\(embedder_web_contents\)/,
  )

  const restore = sliceBetween(
    holder,
    'WebContentsHolder::RestoreWindowSession(',
    'WebContentsHolder::ExtensionTabDetails BuildExtensionTabDetailsForHolder',
  )
  assert.match(
    restore,
    /auto\* order = can_restore \? &ReconcileTabOrderForEmbedder\(embedder\) : nullptr/,
  )
  assert.match(
    restore,
    /Registry\(\)\[wc_id\] = std::move\(holder\);[\s\S]*?TabStripModel\* restore_tab_strip_model =\s*GetAuthoritativeTabStripModelForEmbedder\(embedder\);[\s\S]*?const bool restore_model_authoritative =\s*IsTabStripModelAuthoritativeForEmbedder\(embedder\);[\s\S]*?InsertHolderTabIntoModel\(/,
    'constructor restore must resolve TabStripModel authority after each holder registration',
  )
  assert.match(
    restore,
    /if \(!restored_with_tab_strip_model && restore_model_authoritative\) \{[\s\S]*continue;/,
  )

  const moveGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroup(',
    'bool WebContentsHolder::DeleteTabGroup(',
  )
  assertOrder(
    moveGroup,
    [
      'IsTabStripModelAuthoritativeForEmbedder(embedder)',
      'ComputeTabStripModelOrderForEmbedder(embedder)',
      'tab_strip_model->MoveGroupTo(',
    ],
    'live group moves read native order before mutating the native group',
  )
  assert.match(
    moveGroup,
    /tab_strip_model->MoveGroupTo\([\s\S]*if \(tab_strip_model_authoritative\) \{[\s\S]*Failed to move group with authoritative TabStripModel[\s\S]*auto& order = TabOrderByEmbedder\(\)\[embedder\];/,
  )

  const moveGroupAcrossWindows = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroupToEmbedder(',
    'bool WebContentsHolder::GroupExtensionTabs(',
  )
  assertOrder(
    moveGroupAcrossWindows,
    [
      'GetSupportedTabStripModelForEmbedder(source_embedder)',
      'GetSupportedTabStripModelForEmbedder(target_embedder)',
      'bool authoritative_model_involved =',
      'Failed to move group with authoritative TabStripModel state',
      'auto& target_order = TabOrderByEmbedder()[target_embedder];',
    ],
    'cross-window group moves fail closed before legacy order mutation',
  )
})

test('fork applies pinned state and complete pinned order as one native model mutation', () => {
  const mojom = readWorkspaceFile('electron-dev/src/electron/shell/common/api/electron_api_contents_view.mojom')
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const service = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_service.cc')
  const native = readWorkspaceFile('electron-dev/src/electron/shell/renderer/api/electron_api_web_contents_native.cc')
  const renderer = readWorkspaceFile('electron-dev/src/electron/lib/renderer/web-contents/web-contents.ts')
  const runtime = readWorkspaceFile('sol/src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const mutation = sliceBetween(
    holder,
    'bool WebContentsHolder::SetPinnedStateAndOrderWithTabStripModel(',
    'bool WebContentsHolder::SetPinnedWithTabStripModel',
  )
  const rendererSetPinned = sliceBetween(
    renderer,
    '  setTabPinned(tab: WebContentsRef, pinned: boolean',
    '  getTabGroups(anchor?: WebContentsRef): WebContentsTabGroup[] {',
  )

  assert.match(
    mojom,
    /\[Sync\] SetPinnedStateAndOrder\([\s\S]*array<int32> pinned_wc_ids[\s\S]*bool success, bool changed, string error, array<int32> wc_ids[\s\S]*string tab_states_json/,
  )
  assert.match(native, /\.SetMethod\("setPinnedStateAndOrder",[\s\S]*SetPinnedStateAndOrder_\)/)
  assert.match(service, /WebContentsHolder::SetPinnedStateAndOrderWithTabStripModel\(/)
  assert.match(rendererSetPinned, /getBinding\(\)\.setPinnedStateAndOrder\(/)
  assert.doesNotMatch(rendererSetPinned, /handle\.setPinned\(|moveTabsToIndex|webContents\.moveTabs/)

  assertOrder(
    mutation,
    [
      'if (!desired_pinned_wc_ids.insert(pinned_wc_id).second)',
      'return fail("Pinned order contains duplicate tab ids");',
      'if (desired_pinned_wc_ids != expected_pinned_wc_ids)',
      '"Pinned order must contain every final pinned tab exactly once"',
      'if (is_noop)',
      'tab_strip_model->SetTabPinned(original_target_index, pinned);',
      'tab_strip_model->MoveWebContentsAt(',
      'MirrorTabStripModelStateToHolders(',
    ],
    'atomic pinned mutation validates completely before touching TabStripModel and mirrors holder state once after the final layout',
  )
  assert.equal(countMatches(mutation, /MirrorTabStripModelStateToHolders\(/g), 1)
  assert.equal(countMatches(mutation, /WriteTabOrderFallbackForEmbedder\(/g), 0)
  assert.match(
    mutation,
    /NotifyTabMoved\([\s\S]*old_index_it->second,[\s\S]*static_cast<int32_t>\(index\)/,
  )
  assert.match(runtime, /const nativePinnedOrder = pinned \? requestedPinnedTabIds : options\.order/)
  assert.match(runtime, /order: nativePinnedOrder/)
})

test('fork lazy restore placeholders enter the model as deferred holders', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const restore = sliceBetween(
    holder,
    'WebContentsHolder::RestoreWindowSession(',
    'WebContentsHolder::ExtensionTabDetails BuildExtensionTabDetailsForHolder',
  )
  const modelOrder = sliceBetween(
    holder,
    'std::optional<std::vector<int32_t>> ComputeTabStripModelOrderForEmbedder(\n    content::WebContents* embedder) {',
    'BrowserWindowInterface* GetBrowserWindowInterfaceForEmbedder',
  )
  const materialize = sliceBetween(
    holder,
    'bool WebContentsHolder::MaterializeLightweightTab',
    'std::string WebContentsHolder::GetTabLayoutJsonForEmbedder',
  )

  assert.doesNotMatch(holder, /LightweightTabRegistry/)
  assert.doesNotMatch(holder, /LightweightTabFromId/)
  assert.doesNotMatch(holder, /BuildExtensionTabDetailsForLightweightTab/)
  assert.doesNotMatch(holder, /contains-lightweight-tabs/)
  assert.doesNotMatch(holder, /materialized = false/)
  assert.doesNotMatch(restore, /restoreMode", "lightweight"/)
  assert.match(restore, /const bool deferred_model_tab = tab\.lazy_browser_tab && !active/)
  assert.match(
    restore,
    /std::make_unique<WebContentsHolder>\([\s\S]*deferred_model_tab/,
  )
  assert.match(
    restore,
    /tab_diagnostic\.Set\("restoreMode",\s*deferred_model_tab \? "deferred-model" : "serialized"\)/,
  )
  assert.match(
    restore,
    /tab_diagnostic\.Set\("modelRestoreMode",[\s\S]*\? "tabStripModelInsert"[\s\S]*: "holderFallback"\)/,
  )
  assert.match(restore, /"tabStripModelTransfer"/)
  assert.match(
    restore,
    /model_transfer\.attempted[\s\S]*\? "transferFailed"[\s\S]*: "unsupportedTabStripModel"/,
  )
  assert.match(
    restore,
    /tab_diagnostic\.Set\("modelRestoreError", model_transfer\.error\)/,
  )
  assert.doesNotMatch(restore, /model_restore_skipped_reason = "deferredModelTab"/)
  assert.match(restore, /model_restore_skipped_reason = "unsupportedTabStripModel"/)
  assert.match(restore, /model_restore_skipped_reason = "insertFailed"/)
  assert.match(
    restore,
    /TabStripModel\* restore_tab_strip_model =\s*GetAuthoritativeTabStripModelForEmbedder\(embedder\)/,
  )
  assert.doesNotMatch(restore, /deferred_model_tab \? nullptr/)
  assert.match(restore, /tab_diagnostic\.Set\("lazyBrowserTab", deferred_model_tab\)/)
  assert.doesNotMatch(modelOrder, /holder_order/)
  assert.doesNotMatch(modelOrder, /ComputeTabOrderForEmbedder\(embedder\)/)
  assert.match(modelOrder, /model_order\.reserve\(tab_strip_model->count\(\)\)/)
  assert.match(
    modelOrder,
    /WebContentsHolder::FromWebContents\(\s*tab_strip_model->GetWebContentsAt\(/,
  )
  assert.match(modelOrder, /holder->embedder_web_contents\(\) != embedder/)
  assert.doesNotMatch(modelOrder, /CountLiveTabsForEmbedder\(embedder\)/)
  assert.match(materialize, /auto\* holder = FromId\(wc_id\)/)
  assert.match(materialize, /if \(!HolderIsLive\(holder\)\)/)
  assert.match(materialize, /holder->embedder_web_contents\(\) != embedder/)
  assert.match(materialize, /holder->EnsureBrowserTabServicesInitialized\(\)/)
  assert.doesNotMatch(materialize, /std::make_unique<WebContentsHolder>/)
})

test('fork restore insertion reuses tabs already inserted by the shadow model', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const insertHolderTab = sliceBetweenLast(
    holder,
    'int InsertHolderTabIntoModel(',
    'bool GetSortedTabStripModelIndicesForHolderIds',
  )
  const existingIndexCheck = insertHolderTab.indexOf(
    'target_model->GetIndexOfWebContents(',
  )
  const detachedTabCreation = insertHolderTab.indexOf(
    'detached_tab_model = std::make_unique<tabs::TabModel>(',
  )

  assert.notEqual(existingIndexCheck, -1)
  assert.notEqual(detachedTabCreation, -1)
  assert.ok(existingIndexCheck < detachedTabCreation)
  assert.match(insertHolderTab, /if \(existing_index != TabStripModel::kNoTab\)/)
  assert.match(insertHolderTab, /target_model->SetTabPinned\(updated_index, pinned\)/)
  assert.match(insertHolderTab, /target_model->MoveWebContentsAt\(/)
  assert.match(insertHolderTab, /target_model->ActivateTabAt\(updated_index\)/)
  assert.match(insertHolderTab, /return updated_index/)
})

test('fork live tab group details read visual state and index from TabGroupModel', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const header = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.h')
  const visualProjection = sliceBetween(
    holder,
    'void ApplyTabGroupVisualDataToExtensionDetails',
    'std::optional<int32_t> FirstTabStripModelIndexForGroup',
  )
  const modelIndex = sliceBetween(
    holder,
    'std::optional<int32_t> FirstTabStripModelIndexForGroup',
    'base::Value::List IntVectorToValue',
  )
  const supportedResolvedModelData = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::SupportedLiveTabGroupResolvedModelData>\nWebContentsHolder::ResolveSupportedLiveTabGroupModelData',
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::ProjectSupportedLiveTabGroupDetailsFromResolvedModelData',
  )
  const supportedGroupDetails = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::ProjectSupportedLiveTabGroupDetailsFromResolvedModelData',
    'WebContentsHolder::FirstLiveHolderForTabGroupFromHolderFallback',
  )
  const unsupportedDisplayProjectionSource = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::UnsupportedLiveTabGroupDetailsOwnerProjection>\nWebContentsHolder::ResolveUnsupportedLiveTabGroupDetailsOwnerProjection',
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::BuildTabGroupDetails(int32_t group_id)',
  )
  const buildGroupDetails = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::BuildTabGroupDetails(int32_t group_id)',
    'base::Value::Dict WebContentsHolder::BuildTabGroupValue',
  )
  const preservedEmptyProjectionDetails =
    preservedEmptyDetailsProjectionFromBuildGroupDetails(buildGroupDetails)
  const updateGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::UpdateTabGroup',
    'bool WebContentsHolder::MoveTabGroup(',
  )
  const supportedVisuals = sliceBetween(
    holder,
    'bool WebContentsHolder::ApplySupportedLiveTabGroupVisualsFromExtensionDetails',
    'ClearTabGroupSidecarNonMetadataRecordsForSupportedLiveModel(',
  )
  const groupTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::GroupTabs',
    'bool WebContentsHolder::CreateEmptyTabGroup',
  )
  const groupTransfer = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroupToEmbedder',
    'bool WebContentsHolder::GetBrowserTabState',
  )

  assert.match(holder, /#include "components\/tabs\/public\/tab_group\.h"/)
  assert.doesNotMatch(holder, /BuildSupportedLiveTabGroupDetailsFromModel\(/)
  assert.doesNotMatch(header, /BuildSupportedLiveTabGroupDetailsFromModel\(/)
  assert.match(visualProjection, /details->collapsed = visual_data\.is_collapsed\(\)/)
  assert.match(visualProjection, /details->color = TabGroupColorIdToString\(visual_data\.color\(\)\)/)
  assert.match(visualProjection, /base::UTF16ToUTF8\(visual_data\.title\(\)\)/)
  assert.match(visualProjection, /preserve_empty_title/)

  assert.match(modelIndex, /tab_strip_model->GetTabGroupForTab\(index\) == group_id/)
  assert.match(supportedResolvedModelData, /FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)/)
  assert.match(supportedResolvedModelData, /GetSupportedTabStripModelForEmbedder\(\s*live_holder->embedder_web_contents\(\)\)/)
  assert.match(supportedResolvedModelData, /TabStripGroupIdFromNativeGroupId\(group_id\)/)
  assert.match(supportedResolvedModelData, /tab_strip_model->group_model\(\)->ContainsTabGroup\(\*native_group_id\)/)
  assert.match(supportedResolvedModelData, /tab_strip_model->group_model\(\)->GetTabGroup\(\*native_group_id\)/)
  assert.match(supportedResolvedModelData, /model_data\.live_holder = live_holder/)
  assert.match(supportedResolvedModelData, /model_data\.visual_data = native_group->visual_data\(\)/)
  assert.match(supportedResolvedModelData, /model_data\.model_index =\s*FirstTabStripModelIndexForGroup\(tab_strip_model, \*native_group_id\)/)
  assert.doesNotMatch(
    supportedResolvedModelData,
    /ProjectSupportedLiveTabGroupDetailsFromResolvedModelData|ExtensionTabGroupDetails|TabGroupSidecar|sidecar\./,
  )
  assert.match(supportedGroupDetails, /ApplyTabGroupVisualDataToExtensionDetails\(/)
  assert.match(supportedGroupDetails, /details\.index = model_index/)
  assert.match(
    supportedGroupDetails,
    /details\.metadata_json = metadata_json/,
  )
  assert.doesNotMatch(
    supportedGroupDetails,
    /FirstLiveHolderForTabGroupFromSupportedModel|GetSupportedTabStripModelForEmbedder|TabStripGroupIdFromNativeGroupId|group_model\(\)|FirstTabStripModelIndexForGroup|TabGroupSidecar|sidecar\./,
  )
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupResolvedContext/)
  assert.match(header, /ResolveUnsupportedLiveTabGroupDetailsOwnerProjection/)
  assertNoGenericTabGroupDetailsAvailableSource(header)
  assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header)
  assert.doesNotMatch(header, /BuildSupportedLiveTabGroupDetailsFromAvailableModel/)
  assert.doesNotMatch(header, /BuildPreservedEmptyTabGroupDetailsFromAvailableSidecar/)
  assert.doesNotMatch(header, /IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate/)
  assert.doesNotMatch(holder, /IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate/)
  assertUnsupportedLiveOwnerProjectionResolver(unsupportedDisplayProjectionSource)
  assertInlineTabGroupDetailsSourceOrder(buildGroupDetails)
  assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header)
  assert.match(
    header,
    /struct UnsupportedLiveTabGroupDetailsOwnerProjection \{[^}]*int32_t window_id = -1;[^}]*raw_ptr<content::BrowserContext> browser_context = nullptr;[^}]*\};/,
  )
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupDetailsOwnerProjectionFromLiveHolder/)
  assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header)
  assertPreservedEmptyDetailsProjection(preservedEmptyProjectionDetails)
  assertInlineTabGroupDetailsSourceOrder(buildGroupDetails)
  assert.doesNotMatch(buildGroupDetails, /TabGroupSidecarEntry default_metadata_entry|metadata_sidecar/)
  assert.doesNotMatch(buildGroupDetails, /TabGroupSidecarEntry default_entry/)
  assert.doesNotMatch(buildGroupDetails, /default_unsupported_live_display_entry/)
  assert.doesNotMatch(buildGroupDetails, /FirstUnsupportedLiveTabGroupDisplayFallbackHolder\(group_id\)/)
  assert.doesNotMatch(buildGroupDetails, /BuildUnsupportedLiveTabGroupDetailsFromSidecarSnapshot\(/)
  assert.doesNotMatch(buildGroupDetails, /BuildUnsupportedLiveTabGroupDetailsFromPreSidecarDisplayFallback\(/)
  assert.doesNotMatch(buildGroupDetails, /BuildUnsupportedLiveTabGroupDetailsFromSidecar\(/)
  assert.doesNotMatch(buildGroupDetails, /BuildPreservedEmptyTabGroupDetailsFromSidecar\(/)
  assert.doesNotMatch(buildGroupDetails, /if \(!sidecar_snapshot\)/)
  assert.doesNotMatch(buildGroupDetails, /BuildSidecarBackedTabGroupDetails/)
  assert.doesNotMatch(buildGroupDetails, /ApplyTabGroupVisualDataToExtensionDetails/)

  assert.match(updateGroup, /ApplySupportedLiveTabGroupVisualsFromExtensionDetails\(\s*group_id, live_embedder/)
  assert.match(supportedVisuals, /tab_strip_model->ChangeTabGroupVisuals\(/)
  assert.match(updateGroup, /\*metadata = std::move\(updated_metadata\)/)
  assert.match(groupTabs, /if \(group_was_empty\)[\s\S]*tab_strip_model->ChangeTabGroupVisuals\(/)
  assert.match(groupTransfer, /target_model->ChangeTabGroupVisuals\(/)
})

test('fork shadow tab-strip sync preserves native live group visuals when membership is unchanged', () => {
  const browserWindow = readWorkspaceFile('electron-dev/src/electron/shell/browser/browser_window/electron_browser_window_interface.cc')
  const sync = sliceBetween(
    browserWindow,
    'void ElectronBrowserWindowInterface::SyncShadowTabStripModel()',
    'void ElectronBrowserWindowInterface::ClearShadowTabStripModel()',
  )
  const desiredGroup = sliceBetween(
    sync,
    'auto desired_group_for = [&desired_tabs]',
    'auto desired_native_group_for =',
  )
  const desiredNativeGroup = sliceBetween(
    sync,
    'auto desired_native_group_for =',
    'std::vector<int> ungroup_indices;',
  )
  const nativeGroupIds = sliceBetween(
    sync,
    'std::vector<int32_t> native_group_ids;',
    'for (int32_t native_group_id : native_group_ids)',
  )

  assert.match(sync, /std::vector<const extension_tabs::ExtensionTabInfo\*> desired_tabs/)
  assert.match(sync, /if \(IsShadowTabStripModelWebContents\(tab_info\.web_contents\.get\(\)\)\)\s*desired_tabs\.push_back\(&tab_info\)/)
  assert.match(sync, /if \(desired_tabs\.empty\(\)\)\s*\{\s*ClearShadowTabStripModel\(\);\s*return;\s*\}/)
  assert.doesNotMatch(sync, /!CanMirrorToShadowTabStripModel\(\*info\)[\s\S]*ClearShadowTabStripModel\(\)/)
  assert.match(sync, /std::set<content::WebContents\*> selected_contents/)
  assert.match(sync, /if \(tab_info->active \|\| tab_info->highlighted\)\s*selected_contents\.insert\(web_contents\)/)
  assert.match(sync, /ui::ListSelectionModel selection_model/)
  assert.match(sync, /selection_model\.AddIndexToSelection\(index\)/)
  assert.match(sync, /selection_model\.set_active\(active_index\)/)
  assert.match(sync, /tab_strip_model_->SetSelectionFromModel\(selection_model\)/)
  assert.match(desiredGroup, /if \(tab_info->group_id >= 0\)\s*return NativeGroupIdToTabGroupId\(tab_info->group_id\)/)
  assert.match(desiredGroup, /auto\* holder = WebContentsHolder::FromWebContents\(web_contents\)/)
  assert.match(desiredGroup, /return holder \? NativeGroupIdToTabGroupId\(holder->group_id\(\)\)\s*: std::nullopt;/)
  assert.match(desiredNativeGroup, /if \(tab_info->group_id >= 0\)\s*return tab_info->group_id/)
  assert.match(desiredNativeGroup, /auto\* holder = WebContentsHolder::FromWebContents\(web_contents\)/)
  assert.match(desiredNativeGroup, /return holder \? holder->group_id\(\) : -1;/)
  assert.match(nativeGroupIds, /int32_t native_group_id = tab_info->group_id/)
  assert.match(nativeGroupIds, /if \(native_group_id < 0\)\s*\{\s*auto\* holder =\s*WebContentsHolder::FromWebContents\(tab_info->web_contents\.get\(\)\)/)
  assert.match(nativeGroupIds, /if \(holder\)\s*native_group_id = holder->group_id\(\)/)
  assert.match(sync, /bool needs_group_update = false/)
  assert.match(sync, /std::optional<tab_groups::TabGroupVisualData> visual_data/)
  assert.match(sync, /if \(needs_group_update\)\s*visual_data = GetShadowGroupVisualData\(native_group_id\)/)
  assert.match(sync, /if \(needs_group_update\)\s*tab_strip_model_->AddToGroupForRestore\(group_indices, \*group\)/)
  assert.match(sync, /Supported live group visuals are native model truth/)
  assert.match(sync, /if \(!needs_group_update\)\s*continue;\s*if \(!visual_data\)\s*continue;/)
  assert.ok(
    sync.indexOf('visual_data = GetShadowGroupVisualData(native_group_id)') <
      sync.indexOf('tab_strip_model_->AddToGroupForRestore(group_indices, *group)'),
    'shadow sync should snapshot holder/sidecar visuals before a membership repair can create default model visuals',
  )
  assert.ok(
    sync.indexOf('if (!needs_group_update)') <
      sync.indexOf('if (!visual_data)'),
    'shadow sync should only apply holder/sidecar visuals after repairing group membership',
  )
  assert.ok(
    sync.indexOf('visual_data = GetShadowGroupVisualData(native_group_id)') <
      sync.indexOf('tab_strip_model_->ChangeTabGroupVisuals(*group, *visual_data)'),
    'holder/sidecar visual fallback should be the input to the guarded repair write',
  )
})

test('fork live tab group existence and enumeration prefer TabGroupModel', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const header = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.h')
  const firstLive = sliceBetween(
    holder,
    'WebContentsHolder::FirstLiveHolderForTabGroupFromSupportedModel',
    'std::vector<int32_t>\nWebContentsHolder::LiveTabGroupIdsForBrowserContextFromSupportedModels',
  )
  const liveIds = sliceBetween(
    holder,
    'std::vector<int32_t>\nWebContentsHolder::LiveTabGroupIdsForBrowserContextFromSupportedModels',
    'std::optional<WebContentsHolder::SupportedLiveTabGroupResolvedModelData>\nWebContentsHolder::ResolveSupportedLiveTabGroupModelData',
  )
  const buildGroupDetails = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::BuildTabGroupDetails(int32_t group_id)',
    'base::Value::Dict WebContentsHolder::BuildTabGroupValue',
  )
  const listGroups = sliceBetween(
    holder,
    'WebContentsHolder::GetExtensionTabGroupDetailsForBrowserContext',
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::GetExtensionTabGroupDetailsById',
  )
  const hasLiveTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::TabGroupHasLiveTabs',
    'std::optional<int32_t> WebContentsHolder::FirstTabOrderIndexForGroup',
  )
  const hasTabGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::HasTabGroup',
    'void WebContentsHolder::PruneEmptyTabGroups',
  )
  const prune = sliceBetween(
    holder,
    'void WebContentsHolder::PruneEmptyTabGroups',
    'bool WebContentsHolder::GroupTabs',
  )

  assert.match(header, /FirstLiveHolderForTabGroupFromSupportedModel/)
  assert.match(header, /LiveTabGroupIdsForBrowserContextFromSupportedModels/)
  assert.match(header, /SupportedLiveTabGroupResolvedModelData/)
  assert.match(header, /ResolveSupportedLiveTabGroupModelData/)
  assert.match(header, /ProjectSupportedLiveTabGroupDetailsFromResolvedModelData/)
  assert.doesNotMatch(header, /BuildSupportedLiveTabGroupDetailsFromAvailableModel/)
  assert.match(header, /FirstLiveHolderForTabGroupFromHolderFallback/)
  assert.doesNotMatch(header, /FirstUnsupportedLiveTabGroupDisplayFallbackHolder/)
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupDisplayFallbackHolder/)
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupDisplayFallbackEntryFromSidecarSnapshot/)
  assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header)
  assert.doesNotMatch(header, /ProjectUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromSidecarSnapshot/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromPreSidecarDisplayFallback/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromAvailableFallback/)
  assert.doesNotMatch(header, /ExtensionTabGroupDetails[\s\S]*ProjectUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry/)
  assert.doesNotMatch(header, /BuildTabGroupDetailsFromAvailableSources/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromSidecar\(/)
  assert.doesNotMatch(header, /BuildPreservedEmptyTabGroupDetailsFromProjection/)
  assert.doesNotMatch(header, /BuildPreservedEmptyTabGroupDetailsFromSidecar/)
  assert.doesNotMatch(header, /BuildSidecarBackedTabGroupDetails/)

  assert.match(firstLive, /TabStripGroupIdFromNativeGroupId\(group_id\)/)
  assert.match(firstLive, /GetSupportedTabStripModelForEmbedder\(embedder\)/)
  assert.match(firstLive, /tab_strip_model->group_model\(\)->ContainsTabGroup\(\*native_group_id\)/)
  assert.match(firstLive, /tab_strip_model->GetTabGroupForTab\(index\) != \*native_group_id/)
  assert.match(firstLive, /FromWebContents\(tab_strip_model->GetWebContentsAt\(index\)\)/)

  assert.match(liveIds, /LiveTabGroupIdsForBrowserContextFromSupportedModels/)
  assert.match(liveIds, /GetSupportedTabStripModelForEmbedder\(embedder\)/)
  assert.match(liveIds, /NativeGroupIdFromTabStripGroupId\(\*native_group_id\)/)
  assert.match(liveIds, /seen_group_ids\.insert\(\*group_id\)/)

  assertInlineTabGroupDetailsSourceOrder(buildGroupDetails)
  assert.doesNotMatch(buildGroupDetails, /TabGroupSidecarEntry default_metadata_entry|metadata_sidecar/)
  assert.doesNotMatch(buildGroupDetails, /FirstLiveHolderForTabGroupFromHolderFallback\(group_id\)/)
  assert.doesNotMatch(buildGroupDetails, /BuildUnsupportedLiveTabGroupDetailsFromSidecarSnapshot\(/)
  assert.doesNotMatch(buildGroupDetails, /BuildUnsupportedLiveTabGroupDetailsFromPreSidecarDisplayFallback\(/)
  assert.doesNotMatch(buildGroupDetails, /default_unsupported_live_display_entry/)
  assert.doesNotMatch(buildGroupDetails, /TabGroupSidecarEntry default_entry/)

  assert.ok(
    listGroups.indexOf('LiveTabGroupIdsForBrowserContextFromSupportedModels(browser_context)') <
      listGroups.indexOf('for (const auto& [wc_id, holder] : Registry())'),
    'group listing should enumerate native model groups before holder fallback',
  )
  assert.match(listGroups, /seen_group_ids\.insert\(group_id\)/)
  assert.match(listGroups, /PreservedEmptyTabGroupSidecarIdsForBrowserContext\(browser_context\)/)

  assert.match(hasLiveTabs, /FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)/)
  assert.ok(
    hasLiveTabs.indexOf('FirstLiveHolderForTabGroupFromSupportedModel(group_id)') <
      hasLiveTabs.indexOf('for (const auto& [wc_id, holder] : Registry())'),
    'TabGroupHasLiveTabs should query the native model before holder fallback',
  )
  assert.match(hasTabGroup, /FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)/)
  assert.match(hasTabGroup, /TabGroupSidecarExists\(group_id\)/)
  assert.ok(
    prune.indexOf('LiveTabGroupIdsForBrowserContextFromSupportedModels(nullptr)') <
      prune.indexOf('for (const auto& [wc_id, holder] : Registry())'),
    'pruning should collect native model live groups before holder fallback',
  )
})

test('fork live tab group order persistence is model-first with empty sidecar fallback', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const header = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.h')
  const firstOrderIndex = sliceBetween(
    holder,
    'Shared read-only order-index resolver for details',
    'std::optional<int32_t> WebContentsHolder::TabOrderIndexForWebContentsId',
  )
  const tabOrderIndexProjection = sliceBetween(
    holder,
    'Read-only live-order vector projection for group-order fallback',
    'void WebContentsHolder::StoreEmptyTabGroupSidecarFromLiveTabs',
  )
  const storeEmptyOrder = sliceBetween(
    holder,
    'void WebContentsHolder::StoreEmptyTabGroupSidecarFromLiveTabs',
    'RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs(',
  )
  const unsupportedSidecarStageGate = sliceBetween(
    holder,
    'CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder(',
    'bool WebContentsHolder::StageUnsupportedLiveTabGroupSidecarRemovedEventPayload',
  )
  const unsupportedDisplayRecord = sliceBetween(
    holder,
    'Multi-caller unsupported-live display fallback boundary for create',
    'Multi-caller preserved-empty optional order boundary for restore',
  )
  const preservedOrderIndex = sliceBetween(
    holder,
    'Multi-caller preserved-empty optional order boundary for restore',
    'bool WebContentsHolder::ApplySupportedLiveTabGroupVisualsFromExtensionDetails',
  )
  const unsupportedRemovedEventPayload = sliceBetween(
    holder,
    'Multi-caller unsupported-live removed-event owner/optional-visual payload',
    'void WebContentsHolder::ApplyTabGroupSidecarPreservedEmptyVisuals',
  )
  const unsupportedOrderRefresh = sliceBetween(
    holder,
    'Order-only unsupported-live refresh boundary for create fallback',
    'bool WebContentsHolder::PruneSupportedLiveTabGroupSidecarNonMetadataRecords',
  )
  const supportedLiveRecordPrune = sliceBetween(
    holder,
    'Boolean supported-live cleanup/fallback decision boundary',
    'void WebContentsHolder::EnsureTabGroup',
  )
  const ensureGroup = sliceBetween(
    holder,
    'void WebContentsHolder::EnsureTabGroup',
    'bool WebContentsHolder::HasTabGroup',
  )
  const ensureMissingOrderStage = sliceBetween(
    ensureGroup,
    'if (!entry.unsupported_live_display_order_index',
    '  ReserveNativeTabGroupId(group_id);',
  )
  const ensureHolderHintGate = sliceBetween(
    ensureGroup,
    'const bool can_stage_holder_hint_sidecar =',
    '  if (can_stage_holder_hint_sidecar)',
  )
  const createTab = sliceBetween(
    holder,
    'int32_t WebContentsHolder::Create(',
    'WebContentsHolder::CreateDisplayMediaStreamUI(',
  )
  const destroy = sliceBetween(
    holder,
    'void WebContentsHolder::DestroyImpl',
    'void WebContentsHolder::FinishDeferredGuestTeardown',
  )
  const restore = sliceBetween(
    holder,
    'WebContentsHolder::RestoreWindowSession(',
    'WebContentsHolder::ExtensionTabDetails BuildExtensionTabDetailsForHolder',
  )
  const adopt = sliceBetween(
    holder,
    'bool WebContentsHolder::AdoptIntoEmbedder',
    'bool WebContentsHolder::PromoteDetachedIntoEmbedder',
  )
  const promoteOne = sliceBetween(
    holder,
    'bool WebContentsHolder::PromoteDetachedIntoEmbedder',
    'bool WebContentsHolder::PromoteDetachedManyIntoEmbedder',
  )
  const promoteMany = sliceBetween(
    holder,
    'bool WebContentsHolder::PromoteDetachedManyIntoEmbedder',
    'bool WebContentsHolder::MoveToIndex',
  )
  const moveToIndex = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveToIndex(int32_t wc_id, int32_t to_index)',
    'int32_t WebContentsHolder::CreateTabGroup',
  )
  const groupTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::GroupTabs',
    'bool WebContentsHolder::CreateEmptyTabGroup',
  )
  const ungroupTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::UngroupTabs',
    'std::vector<WebContentsHolder::ExtensionTabGroupDetails>',
  )
  const createEmptyGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::CreateEmptyTabGroup',
    'bool WebContentsHolder::UngroupTabs',
  )
  const moveGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroup',
    'bool WebContentsHolder::DeleteTabGroup',
  )
  const moveWithModel = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveToIndexWithTabStripModel',
    'bool WebContentsHolder::SetPinnedWithTabStripModel',
  )
  const groupTransfer = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroupToEmbedder',
    'bool WebContentsHolder::GetBrowserTabState',
  )
  const stash = sliceBetween(
    holder,
    'bool WebContentsHolder::StashForLiveRestoreClose',
    'void WebContentsHolder::ResolveCloseRequest',
  )

  assert.doesNotMatch(header, /TabGroupHasSupportedModelHost/)
  assert.doesNotMatch(holder, /TabGroupHasSupportedModelHost/)
  assert.doesNotMatch(header, /IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate/)
  assert.doesNotMatch(holder, /IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate/)
  assert.match(header, /StoreEmptyTabGroupSidecarFromLiveTabs/)
  assert.match(header, /Shared one-pass unsupported-live staging gate/)
  assert.match(header, /removed-event payload and[\s\S]*display fallback helpers/)
  assert.match(header, /CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder/)
  assert.doesNotMatch(header, /CanReachUnsupportedTabGroupFallbackFromHolderHint/)
  assert.doesNotMatch(holder, /CanReachUnsupportedTabGroupFallbackFromHolderHint/)
  assert.doesNotMatch(header, /ShouldSeedUnsupportedTabGroupRemovedEventPayloadOwner/)
  assert.doesNotMatch(header, /ShouldStoreUnsupportedLiveTabGroupRemovedEventPayloadOwner/)
  assert.doesNotMatch(header, /ShouldSeedUnsupportedTabGroupDisplayFallbackOrderFromHolder/)
  assert.doesNotMatch(header, /ShouldSeedUnsupportedTabGroupSidecarDisplayFallbackOrder/)
  assert.doesNotMatch(header, /FirstLiveHolderForLegacyOrStaleTabGroupFallback/)
  assert.doesNotMatch(holder, /FirstLiveHolderForLegacyOrStaleTabGroupFallback/)
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupRemovedEventPayloadOwnerHolder/)
  assert.doesNotMatch(holder, /ResolveUnsupportedLiveTabGroupRemovedEventPayloadOwnerHolder/)
  assert.doesNotMatch(header, /FirstUnsupportedLiveTabGroupRemovedEventPayloadOwnerHolder/)
  assert.doesNotMatch(header, /FirstUnsupportedLiveTabGroupDisplayFallbackHolder/)
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupDisplayFallbackHolder/)
  assert.doesNotMatch(header, /ShouldStoreUnsupportedLiveTabGroupDisplayFallback/)
  assert.doesNotMatch(holder, /ShouldStoreUnsupportedLiveTabGroupDisplayFallback/)
  assert.doesNotMatch(header, /ShouldSeedUnsupportedTabGroupSidecarFallback/)
  assert.doesNotMatch(header, /ShouldStoreUnsupportedTabGroupSidecarFallback/)
  assert.doesNotMatch(header, /ShouldSeedUnsupportedTabGroupOrderSidecarFallback/)
  assert.doesNotMatch(header, /ShouldStoreUnsupportedTabGroupOrderSidecarFallback/)
  assert.match(header, /RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs/)
  assert.match(header, /PruneSupportedLiveTabGroupSidecarNonMetadataRecords/)
  assert.doesNotMatch(header, /RefreshMixedBoundaryTabGroupSidecarRecordsFromLiveTabs/)
  assert.doesNotMatch(holder, /RefreshMixedBoundaryTabGroupSidecarRecordsFromLiveTabs/)
  assert.doesNotMatch(header, /RefreshTabGroupSidecarRecordsFromLiveTabs/)
  assert.doesNotMatch(holder, /RefreshTabGroupSidecarRecordsFromLiveTabs/)
  assert.doesNotMatch(holder, /StoreTabGroupOrderSidecarFallbackFromLiveTabs/)
  assert.doesNotMatch(header, /StoreUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs/)
  assert.doesNotMatch(header, /SyncTabGroupSidecarVisualOrderFromLiveTabs/)

  assert.match(header, /Shared read-only order-index resolver for details,[\s\S]*restore fallback/)
  assert.match(header, /preserved-empty capture,[\s\S]*unsupported refresh,[\s\S]*update staging/)
  assert.match(header, /returns[\s\S]*nullopt[\s\S]*invalid[\s\S]*group ids/)
  assert.match(header, /resolves supported[\s\S]*TabGroupModel[\s\S]*first/)
  assert.match(header, /filters legacy\/stale[\s\S]*holder-order fallback[\s\S]*liveness,[\s\S]*group id,[\s\S]*embedder/)
  assert.match(header, /delegates vector[\s\S]*projection[\s\S]*TabOrderIndexForWebContentsId/)
  assert.match(
    header,
    /sidecar writes,[\s\S]*staging,[\s\S]*metadata,[\s\S]*details[\s\S]*construction,[\s\S]*supported-model writes[\s\S]*caller-specific helpers/,
  )
  assert.equal(
    countMatches(holder, /FirstTabOrderIndexForGroup\(group_id\)/g),
    5,
    'FirstTabOrderIndexForGroup should remain shared by details, restore fallback, capture, refresh, and update callers',
  )
  assert.match(firstOrderIndex, /Shared read-only order-index resolver for details,[\s\S]*restore fallback/)
  assert.match(firstOrderIndex, /preserved-empty capture,[\s\S]*unsupported refresh,[\s\S]*update staging/)
  assert.match(firstOrderIndex, /returns[\s\S]*nullopt[\s\S]*invalid group[\s\S]*ids/)
  assert.match(firstOrderIndex, /resolves supported TabGroupModel first/)
  assert.match(firstOrderIndex, /filters legacy\/stale[\s\S]*holder-order fallback[\s\S]*liveness,[\s\S]*group id,[\s\S]*embedder/)
  assert.match(firstOrderIndex, /delegates vector[\s\S]*projection[\s\S]*TabOrderIndexForWebContentsId/)
  assert.match(
    firstOrderIndex,
    /sidecar writes,[\s\S]*staging,[\s\S]*metadata,[\s\S]*details construction,[\s\S]*supported-model writes[\s\S]*caller-specific helpers/,
  )
  assert.match(firstOrderIndex, /if \(group_id < 0\)\s*return std::nullopt/)
  assert.match(firstOrderIndex, /TabStripGroupIdFromNativeGroupId\(group_id\)/)
  assert.match(firstOrderIndex, /FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)/)
  assert.match(firstOrderIndex, /GetSupportedTabStripModelForEmbedder\(\s*live_holder->embedder_web_contents\(\)\)/)
  assert.match(firstOrderIndex, /FirstTabStripModelIndexForGroup\(tab_strip_model,\s*\*native_group_id\)/)
  assert.ok(
    firstOrderIndex.indexOf('FirstLiveHolderForTabGroupFromSupportedModel(group_id)') <
      firstOrderIndex.indexOf('for (const auto& entry : TabOrderByEmbedder())'),
    'FirstTabOrderIndexForGroup should read native group index before holder order fallback',
  )
  assert.match(firstOrderIndex, /ComputeTabOrderForEmbedder\(embedder\)/)
  assert.match(firstOrderIndex, /HolderIsLive\(holder\)/)
  assert.match(firstOrderIndex, /holder->group_id\(\) != group_id/)
  assert.match(firstOrderIndex, /holder->embedder_web_contents\(\) != embedder/)
  assert.match(firstOrderIndex, /TabOrderIndexForWebContentsId\(live_order, wc_id\)/)
  assert.match(firstOrderIndex, /if \(candidate && \(!best_index \|\| \*candidate < \*best_index\)\)\s*best_index = candidate/)
  assert.match(firstOrderIndex, /return best_index/)
  assert.doesNotMatch(
    firstOrderIndex,
    /FindTabGroupSidecarEntry|EnsureTabGroupSidecarEntry|entry->|StageUnsupported|ApplyPreservedEmptyTabGroupSidecarOrderIndex|ApplyTabGroupSidecar|ClearSupportedLiveTabGroupSidecarNonMetadataRecords|PruneSupportedLiveTabGroupSidecarNonMetadataRecords|ClearTabGroupSidecar|metadata_json|preserved_empty_|unsupported_live_display_|removed_event_|Build[A-Za-z]*TabGroupDetails|ChangeTabGroupVisuals/,
  )
  assert.match(header, /Read-only live-order vector projection shared by group-order fallback/)
  assert.match(header, /holder-hint missing-order staging/)
  assert.match(header, /performs only std::find\/std::distance/)
  assert.match(header, /owns missing-id nullopt semantics/)
  assert.match(
    header,
    /has no[\s\S]*holder\/model lookup,[\s\S]*details,[\s\S]*sidecar inspection,[\s\S]*preserved-empty,[\s\S]*unsupported-live,[\s\S]*removed-event writes,[\s\S]*staging/,
  )
  assert.equal(
    countMatches(holder, /TabOrderIndexForWebContentsId\(/g),
    3,
    'TabOrderIndexForWebContentsId should keep one definition plus group-order fallback and holder-hint staging callers',
  )
  assert.match(tabOrderIndexProjection, /Read-only live-order vector projection/)
  assert.match(tabOrderIndexProjection, /group-order fallback[\s\S]*holder-hint missing-order staging/)
  assert.match(tabOrderIndexProjection, /performs only std::find\/std::distance/)
  assert.match(tabOrderIndexProjection, /owns missing-id nullopt semantics/)
  assert.match(
    tabOrderIndexProjection,
    /has no[\s\S]*holder\/model lookup,[\s\S]*details,[\s\S]*sidecar inspection,[\s\S]*preserved-empty,[\s\S]*unsupported-live,[\s\S]*removed-event writes,[\s\S]*staging/,
  )
  assert.match(
    tabOrderIndexProjection,
    /std::optional<int32_t> WebContentsHolder::TabOrderIndexForWebContentsId\(\s*const std::vector<int32_t>& live_order,\s*int32_t wc_id\)/,
  )
  assert.match(tabOrderIndexProjection, /std::find\(live_order\.begin\(\), live_order\.end\(\), wc_id\)/)
  assert.match(tabOrderIndexProjection, /if \(tab_it == live_order\.end\(\)\)\s*return std::nullopt/)
  assert.match(
    tabOrderIndexProjection,
    /return static_cast<int32_t>\(std::distance\(live_order\.begin\(\), tab_it\)\)/,
  )
  assert.doesNotMatch(
    tabOrderIndexProjection,
    /HolderIsLive|FromId|ComputeTabOrderForEmbedder|TabOrderByEmbedder|GetSupportedTabStripModelForEmbedder|FirstTabOrderIndexForGroup|FindTabGroupSidecarEntry|StageUnsupported|entry\.|entry->|metadata_json|preserved_empty_|unsupported_live_display_|removed_event_|Build[A-Za-z]*TabGroupDetails|EnsureTabGroup\(/,
  )

  assert.match(storeEmptyOrder, /FindTabGroupSidecarEntry\(group_id\)/)
  assert.match(storeEmptyOrder, /TabGroupSidecarPreservesWhenEmpty\(\*entry\)/)
  assert.doesNotMatch(holder, /StorePreservedEmptyTabGroupSidecarVisualsFromModel/)
  assert.match(header, /Empty-transition capture writes supported-model visuals directly/)
  assert.match(header, /preserved-empty sidecar before falling back to holder owner\/order records/)
  assert.match(storeEmptyOrder, /FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)/)
  assert.match(
    storeEmptyOrder,
    /GetSupportedTabStripModelForEmbedder\(\s*live_holder->embedder_web_contents\(\)\)/,
  )
  assert.match(storeEmptyOrder, /tab_strip_model->group_model\(\)->ContainsTabGroup\(\*native_group_id\)/)
  assert.match(storeEmptyOrder, /tab_strip_model->group_model\(\)->GetTabGroup\(\*native_group_id\)/)
  assert.match(storeEmptyOrder, /entry->preserved_empty_collapsed = visual_data\.is_collapsed\(\)/)
  assert.match(storeEmptyOrder, /entry->preserved_empty_color =\s*TabGroupColorIdToString\(visual_data\.color\(\)\)/)
  assert.match(storeEmptyOrder, /entry->preserved_empty_title = base::UTF16ToUTF8\(visual_data\.title\(\)\)/)
  assert.match(storeEmptyOrder, /FirstLiveHolderForTabGroupFromHolderFallback\(group_id\)/)
  assert.ok(
    storeEmptyOrder.indexOf('FirstLiveHolderForTabGroupFromSupportedModel(group_id)') <
      storeEmptyOrder.indexOf('FirstLiveHolderForTabGroupFromHolderFallback(group_id)'),
    'StoreEmptyTabGroupSidecarFromLiveTabs should capture supported-model visual data before holder fallback owner lookup',
  )
  assert.match(storeEmptyOrder, /ApplyTabGroupSidecarPreservedEmptyOwner\(\s*entry/)
  assert.match(storeEmptyOrder, /FirstTabOrderIndexForGroup\(group_id\)/)
  assert.match(storeEmptyOrder, /ApplyPreservedEmptyTabGroupSidecarOrderIndex\(entry, index\)/)
  assert.match(header, /Multi-caller preserved-empty optional order boundary/)
  assert.match(header, /restore,[\s\S]*metadata[\s\S]*defaults,[\s\S]*empty capture,[\s\S]*explicit empty creation,[\s\S]*group moves/)
  assert.equal(
    countMatches(holder, /ApplyPreservedEmptyTabGroupSidecarOrderIndex\(/g),
    6,
    'preserved-empty order should keep one helper definition plus restore, metadata-default, empty-capture, create-empty, and move callers',
  )
  assert.match(preservedOrderIndex, /if \(!entry \|\| !order_index\)\s*return/)
  assert.match(preservedOrderIndex, /Multi-caller preserved-empty optional order boundary/)
  assert.match(preservedOrderIndex, /restore,[\s\S]*metadata[\s\S]*defaults,[\s\S]*empty capture,[\s\S]*explicit empty creation,[\s\S]*group moves/)
  assert.match(preservedOrderIndex, /owns[\s\S]*null\/optional-index guarding/)
  assert.match(
    preservedOrderIndex,
    /writes only preserved_empty_order_index[\s\S]*Unsupported-live,[\s\S]*removed-event,[\s\S]*visual,[\s\S]*owner,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model[\s\S]*writes stay/,
  )
  assert.match(preservedOrderIndex, /entry->preserved_empty_order_index = order_index/)
  assert.doesNotMatch(
    preservedOrderIndex,
    /unsupported_live_display_|removed_event_|preserved_empty_collapsed|preserved_empty_color|preserved_empty_title|preserved_empty_window_id|preserved_empty_browser_context|metadata_json|ApplyTabGroupSidecarSolMetadata|entry->collapsed|entry->color|entry->title|StageUnsupported|ApplyTabGroupSidecarPreservedEmptyVisuals|ApplyTabGroupSidecarPreservedEmptyOwner|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ChangeTabGroupVisuals/,
  )

  assert.match(unsupportedSidecarStageGate, /if \(group_id < 0\)\s*return false/)
  assert.match(unsupportedSidecarStageGate, /bool has_unsupported_live_holder = false/)
  assert.match(unsupportedSidecarStageGate, /!HolderIsLive\(holder\.get\(\)\) \|\|\s*holder->group_id\(\) != group_id/)
  assert.match(unsupportedSidecarStageGate, /!holder->surface_hosted\(\) &&\s*GetSupportedTabStripModelForEmbedder\(holder->embedder_web_contents\(\)\)/)
  assert.match(unsupportedSidecarStageGate, /return false/)
  assert.match(unsupportedSidecarStageGate, /if \(holder->web_contents\(\)\)\s*has_unsupported_live_holder = true/)
  assert.match(unsupportedSidecarStageGate, /has_unsupported_live_holder = true/)
  assert.match(unsupportedSidecarStageGate, /return has_unsupported_live_holder/)
  assert.doesNotMatch(
    unsupportedSidecarStageGate,
    /TabGroupHasSupportedModelHost|IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate|UnsupportedLiveTabGroupDisplayProjectionSource|entry->|entry\.|removed_event_|unsupported_live_display_/,
  )
  assert.equal(
    countMatches(holder, /CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder\(/g),
    3,
    'unsupported-live sidecar reachability gate should stay shared by one definition plus removed-event and display staging callers',
  )
  assert.match(
    unsupportedDisplayRecord,
    /CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder\(group_id\)/,
  )
  assert.match(unsupportedDisplayRecord, /Multi-caller unsupported-live display fallback boundary for create/)
  assert.match(unsupportedDisplayRecord, /restore,[\s\S]*order refresh,[\s\S]*update,[\s\S]*legacy move paths/)
  assert.match(unsupportedDisplayRecord, /reachability gating/)
  assert.match(unsupportedDisplayRecord, /explicit display-record marking/)
  assert.match(unsupportedDisplayRecord, /empty-color filtering/)
  assert.match(unsupportedDisplayRecord, /sparse visual\/order-only writes/)
  assert.match(
    unsupportedDisplayRecord,
    /Supported cleanup,[\s\S]*preserved-empty,[\s\S]*removed-event,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside it/,
  )
  assert.match(unsupportedDisplayRecord, /holder-hint missing-order staging remains direct in EnsureTabGroup/)
  assert.doesNotMatch(unsupportedDisplayRecord, /HolderIsLive\(holder\.get\(\)\)|TabGroupHasSupportedModelHost/)
  assert.equal(
    countMatches(holder, /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(/g),
    6,
    'unsupported-live display fallback should keep one helper definition plus create, restore, refresh, update, and legacy move callers',
  )
  assert.equal(
    countMatches(holder, /entry(?:->|\.)unsupported_live_display_record = true/g),
    2,
    'unsupported-live display record marking should stay centralized in the live helper and EnsureTabGroup holder-hint block',
  )
  assert.equal(
    countMatches(holder, /entry(?:->|\.)unsupported_live_display_order_index = order_index/g),
    2,
    'unsupported-live order-index writes should stay centralized in the live helper and EnsureTabGroup holder-hint block',
  )
  assert.ok(
    unsupportedDisplayRecord.indexOf('CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder') <
      unsupportedDisplayRecord.indexOf('entry->unsupported_live_display_record = true'),
    'unsupported display fallback record writes should resolve display fallback reachability before writes',
  )
  assert.match(
    unsupportedRemovedEventPayload,
    /CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder\(group_id\)/,
  )
  assert.doesNotMatch(unsupportedRemovedEventPayload, /HolderIsLive\(holder\.get\(\)\)|TabGroupHasSupportedModelHost/)
  assert.match(unsupportedRemovedEventPayload, /Multi-caller unsupported-live removed-event owner\/optional-visual payload/)
  assert.match(unsupportedRemovedEventPayload, /create,[\s\S]*update,[\s\S]*adoption,[\s\S]*group-transfer callers/)
  assert.match(unsupportedRemovedEventPayload, /unsupported-live reachability gating/)
  assert.match(unsupportedRemovedEventPayload, /owner-context writes before optional[\s\S]*visuals/)
  assert.match(unsupportedRemovedEventPayload, /display-fallback-success gating for create\/update visual payload/)
  assert.match(unsupportedRemovedEventPayload, /owner-only adoption\/group-transfer seeding/)
  assert.match(unsupportedRemovedEventPayload, /empty-color[\s\S]*filtering/)
  assert.match(
    unsupportedRemovedEventPayload,
    /Unsupported-live display,[\s\S]*preserved-empty,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside it/,
  )
  assert.equal(
    countMatches(holder, /StageUnsupportedLiveTabGroupSidecarRemovedEventPayload\(/g),
    5,
    'removed-event payload helper should stay shared by one definition plus create, update, adopt, and group-transfer callers',
  )
  assert.ok(
    unsupportedRemovedEventPayload.indexOf('CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder') <
        unsupportedRemovedEventPayload.indexOf('entry->removed_event_window_id = window_id'),
    'removed-event payload staging should resolve owner reachability before writes',
  )
  assert.ok(
    unsupportedRemovedEventPayload.indexOf('entry->removed_event_browser_context = browser_context') <
        unsupportedRemovedEventPayload.indexOf('if (stage_visuals)'),
    'removed-event payload staging should write owner context before optional visuals',
  )
  assert.match(unsupportedOrderRefresh, /Order-only unsupported-live refresh boundary for create fallback/)
  assert.match(unsupportedOrderRefresh, /holder-fallback false branches/)
  assert.match(unsupportedOrderRefresh, /owns[\s\S]*sidecar lookup[\s\S]*first-live-order[\s\S]*resolution/)
  assert.match(unsupportedOrderRefresh, /skips staging[\s\S]*sidecar[\s\S]*order index[\s\S]*missing/)
  assert.match(unsupportedOrderRefresh, /delegates[\s\S]*sparse order-only write[\s\S]*unsupported-live display[\s\S]*staging helper/)
  assert.match(
    unsupportedOrderRefresh,
    /Direct sidecar writes,[\s\S]*supported cleanup,[\s\S]*metadata,[\s\S]*details,[\s\S]*preserved-empty,[\s\S]*removed-event[\s\S]*writes stay outside it/,
  )
  assert.match(unsupportedOrderRefresh, /FindTabGroupSidecarEntry\(group_id\)/)
  assert.match(unsupportedOrderRefresh, /if \(!entry\) \{\s*return;\s*\}/)
  assert.match(unsupportedOrderRefresh, /FirstTabOrderIndexForGroup\(group_id\)/)
  assert.match(
    unsupportedOrderRefresh,
    /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(\s*group_id,\s*entry,\s*std::nullopt,\s*std::nullopt,\s*std::nullopt,\s*index\)/,
  )
  assert.equal(
    countMatches(holder, /RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs\(/g),
    6,
    'unsupported-live order refresh should keep one definition plus create fallback and remaining holder-fallback branch callers',
  )
  assert.doesNotMatch(unsupportedOrderRefresh, /ClearSupportedLiveTabGroupSidecarNonMetadataRecords|PruneSupportedLiveTabGroupSidecarNonMetadataRecords/)
  assert.doesNotMatch(
    unsupportedOrderRefresh,
    /entry->|metadata_json|preserved_empty_|removed_event_|ApplyPreservedEmptyTabGroupSidecarOrderIndex|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ChangeTabGroupVisuals|ClearTabGroupSidecar/,
  )
  assert.match(supportedLiveRecordPrune, /FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)/)
  assert.match(supportedLiveRecordPrune, /ClearSupportedLiveTabGroupSidecarNonMetadataRecords\(group_id\)/)
  assert.match(supportedLiveRecordPrune, /owns[\s\S]*supported[\s\S]*TabGroupModel host[\s\S]*existence signal/)
  assert.match(supportedLiveRecordPrune, /delegates[\s\S]*true-branch cleanup[\s\S]*only[\s\S]*group-id[\s\S]*wrapper/)
  assert.match(supportedLiveRecordPrune, /leaves[\s\S]*false-branch unsupported-live display-order refresh[\s\S]*callers/)
  assert.match(
    supportedLiveRecordPrune,
    /Direct sidecar[\s\S]*writes,[\s\S]*staging,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside[\s\S]*this helper/,
  )
  assert.match(supportedLiveRecordPrune, /return false/)
  assert.match(supportedLiveRecordPrune, /return true/)
  assert.doesNotMatch(supportedLiveRecordPrune, /RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs/)

  assert.doesNotMatch(header, /IsUnsupportedTabGroupSidecarHolderHintCandidate/)
  assert.doesNotMatch(holder, /IsUnsupportedTabGroupSidecarHolderHintCandidate/)
  assert.doesNotMatch(header, /StageUnsupportedTabGroupSidecarMissingDisplayOrderFromHolderHint/)
  assert.doesNotMatch(holder, /StageUnsupportedTabGroupSidecarMissingDisplayOrderFromHolderHint/)
  assert.match(ensureHolderHintGate, /holder_hint && holder_hint->web_contents\(\)/)
  assert.match(ensureHolderHintGate, /holder_hint->embedder_web_contents\(\)/)
  assert.match(
    ensureHolderHintGate,
    /!GetSupportedTabStripModelForEmbedder\(\s*holder_hint->embedder_web_contents\(\)\)/,
  )
  assert.equal(
    countMatches(ensureGroup, /GetSupportedTabStripModelForEmbedder\(/g),
    1,
    'EnsureTabGroup should keep the supported-model check in the single holder-hint gate',
  )
  assert.match(ensureMissingOrderStage, /!entry\.unsupported_live_display_order_index &&\s*can_stage_holder_hint_sidecar/)
  assert.match(ensureMissingOrderStage, /ComputeTabOrderForEmbedder\(holder_hint->embedder_web_contents\(\)\)/)
  assert.match(ensureMissingOrderStage, /TabOrderIndexForWebContentsId\(live_order, holder_hint->wc_id\(\)\)/)
  assert.match(ensureMissingOrderStage, /if \(order_index\)/)
  assert.match(ensureMissingOrderStage, /entry\.unsupported_live_display_record = true/)
  assert.match(ensureMissingOrderStage, /entry\.unsupported_live_display_order_index = order_index/)
  assert.ok(
    ensureGroup.indexOf('can_stage_holder_hint_sidecar') <
      ensureGroup.indexOf('entry.removed_event_window_id = holder_hint->extension_window_id()') &&
      ensureGroup.indexOf('entry.removed_event_browser_context') <
        ensureGroup.indexOf('ComputeTabOrderForEmbedder') &&
      ensureGroup.indexOf('ComputeTabOrderForEmbedder') <
        ensureGroup.indexOf('TabOrderIndexForWebContentsId') &&
      ensureGroup.indexOf('TabOrderIndexForWebContentsId') <
        ensureGroup.indexOf('entry.unsupported_live_display_record = true') &&
      ensureGroup.indexOf('entry.unsupported_live_display_record = true') <
        ensureGroup.indexOf('entry.unsupported_live_display_order_index = order_index'),
    'EnsureTabGroup should seed removed-event owner, compute order, project an index, then write the display record',
  )
  assert.doesNotMatch(
    ensureMissingOrderStage,
    /StageUnsupportedTabGroupSidecarDisplayFallbackRecord|StageUnsupportedTabGroupSidecarRemovedEventPayload|Build[A-Za-z]*TabGroupDetails|removed_event_|GetSupportedTabStripModelForEmbedder|holder_hint && holder_hint->web_contents|unsupported_live_display_collapsed|unsupported_live_display_color|unsupported_live_display_title|std::find|std::distance/,
  )
  assert.doesNotMatch(
    ensureHolderHintGate,
    /entry\.|entry->|removed_event_|unsupported_live_display_|StageUnsupported|extension_window_id|GetBrowserContext|ComputeTabOrderForEmbedder|TabOrderIndexForWebContentsId/,
  )
  assert.doesNotMatch(ensureGroup, /CanReachUnsupportedTabGroupFallbackFromHolderHint/)
  assert.doesNotMatch(ensureGroup, /ShouldSeedUnsupportedTabGroupSidecarDisplayFallbackOrder/)
  assert.doesNotMatch(
    ensureMissingOrderStage,
    /GetSupportedTabStripModelForEmbedder\(\s*holder_hint->embedder_web_contents\(\)\)|holder_hint && holder_hint->web_contents\(\)|StageUnsupportedTabGroupSidecarDisplayFallbackRecord\(/,
  )
  assert.doesNotMatch(ensureGroup, /!entry\.order_index/)
  assert.doesNotMatch(header, /StageUnsupportedTabGroupSidecarRemovedEventPayload/)
  assert.doesNotMatch(ensureGroup, /StageUnsupportedTabGroupSidecarRemovedEventPayload/)
  assert.match(ensureGroup, /if \(can_stage_holder_hint_sidecar\)/)
  assert.match(ensureGroup, /entry\.removed_event_window_id = holder_hint->extension_window_id\(\)/)
  assert.match(
    ensureGroup,
    /entry\.removed_event_browser_context =\s*holder_hint->web_contents\(\)->GetBrowserContext\(\)/,
  )
  assert.ok(
    ensureGroup.indexOf('entry.removed_event_browser_context') <
      ensureGroup.indexOf('ComputeTabOrderForEmbedder'),
    'EnsureTabGroup should stage removed-event owner before missing-order materialization',
  )
  assert.match(createTab, /PruneSupportedLiveTabGroupSidecarNonMetadataRecords\(final_group_id\)/)
  assert.match(
    createTab,
    /RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs\(\s*final_group_id\s*\)/,
  )
  assert.match(restore, /FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)[\s\S]*ClearSupportedLiveTabGroupSidecarNonMetadataRecords\(group_id\)[\s\S]*StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(\s*group_id,\s*metadata/)
  assert.match(
    restore,
    /GroupTabs\(group_wc_ids, requested_group_id, &group_id, &error\)[\s\S]*ApplySupportedLiveTabGroupVisualsFromExtensionDetails\(\s*group_id, embedder, group\.collapsed, group\.color, group\.title\)[\s\S]*EnsureTabGroup\(group_id, FromId\(group_wc_ids\.front\(\)\)\)[\s\S]*UpdateTabGroup\(group_wc_ids\.front\(\), group_id/,
    'RestoreWindowSession should write serialized group visuals to the supported model before sidecar metadata update',
  )
  assert.match(destroy, /StoreEmptyTabGroupSidecarFromLiveTabs\(removed_group_id\)/)
  assert.match(groupTabs, /StoreEmptyTabGroupSidecarFromLiveTabs\(affected_group_id\)[\s\S]*tab_strip_model->AddToGroupForRestore/)
  assert.match(ungroupTabs, /StoreEmptyTabGroupSidecarFromLiveTabs\(group_id\)[\s\S]*RemoveFromGroup/)
  assert.match(stash, /StoreEmptyTabGroupSidecarFromLiveTabs\(group_id_\)[\s\S]*DetachTabAtForInsertion/)

  for (const [name, source] of [
    ['restore', restore],
    ['destroy', destroy],
    ['adopt', adopt],
    ['promoteOne', promoteOne],
    ['promoteMany', promoteMany],
    ['moveGroup', moveGroup],
    ['groupTransfer', groupTransfer],
  ] as const) {
    assert.match(
      source,
      /PruneSupportedLiveTabGroupSidecarNonMetadataRecords\(/,
      `${name} should prune supported live sidecar records directly after native model mutation`,
    )
    assert.doesNotMatch(
      source,
      /RefreshMixedBoundaryTabGroupSidecarRecordsFromLiveTabs\(/,
      `${name} already knows its model/fallback branch and should not use the mixed coordinator`,
    )
  }
  for (const [name, source] of [
    ['groupTabs', groupTabs],
    ['ungroupTabs', ungroupTabs],
    ['stash', stash],
  ] as const) {
    assert.match(
      source,
      /PruneSupportedLiveTabGroupSidecarNonMetadataRecords\(/,
      `${name} should prune supported live sidecar records directly after native model mutation`,
    )
  }
  assert.doesNotMatch(createTab, /RefreshMixedBoundaryTabGroupSidecarRecordsFromLiveTabs\(/)
  for (const [name, source] of [
    ['moveToIndex', moveToIndex],
    ['groupTabs', groupTabs],
    ['ungroupTabs', ungroupTabs],
    ['stash', stash],
  ] as const) {
    assert.doesNotMatch(
      source,
      /RefreshMixedBoundaryTabGroupSidecarRecordsFromLiveTabs\(/,
      `${name} should spell branch-specific sidecar fallback responsibilities directly`,
    )
    assert.match(
      source,
      /if \(!PruneSupportedLiveTabGroupSidecarNonMetadataRecords\(group_id\)\) \{[\s\S]*RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs\(\s*group_id/,
      `${name} fallback should prune supported live records before unsupported display-order refresh`,
    )
  }
  assert.doesNotMatch(
    moveWithModel,
    /RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs\(/,
    'model-backed tab moves should not refresh unsupported holder display-order fallback',
  )
  assert.match(
    createEmptyGroup,
    /ApplyPreservedEmptyTabGroupSidecarOrderIndex\(\s*&metadata,\s*ResolveRequestedPreservedEmptyTabGroupOrderIndex\(/,
  )
  assert.doesNotMatch(createEmptyGroup, /metadata\.order_index\.value_or/)
  assert.match(moveGroup, /group_wc_ids\.empty\(\)[\s\S]*GetPreservedEmptyTabGroupSidecarSnapshot\(group_id\)/)
  assert.match(moveGroup, /ApplyPreservedEmptyTabGroupSidecarOrderIndex\(\s*FindTabGroupSidecarEntry\(group_id\),\s*clamped_index\)/)
  assert.match(
    moveGroup,
    /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(\s*group_id,\s*FindTabGroupSidecarEntry\(group_id\),\s*std::nullopt,\s*std::nullopt,\s*std::nullopt,\s*clamped_index\)/,
  )
  assert.match(moveGroup, /PruneSupportedLiveTabGroupSidecarNonMetadataRecords\(group_id\)/)
})

test('fork tab group sidecar stores only empty and unsupported visual state', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const header = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.h')
  const sidecarEntry = sliceBetween(
    header,
    'struct TabGroupSidecarEntry',
    'static std::map<int32_t, TabGroupSidecarEntry>& TabGroupSidecarById',
  )
  const buildGroupDetails = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::BuildTabGroupDetails(int32_t group_id)',
    'base::Value::Dict WebContentsHolder::BuildTabGroupValue',
  )
  const supportedGroupDetails = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::ProjectSupportedLiveTabGroupDetailsFromResolvedModelData',
    'WebContentsHolder::FirstLiveHolderForTabGroupFromHolderFallback',
  )
  const unsupportedDisplayProjectionSource = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::UnsupportedLiveTabGroupDetailsOwnerProjection>\nWebContentsHolder::ResolveUnsupportedLiveTabGroupDetailsOwnerProjection',
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::BuildTabGroupDetails(int32_t group_id)',
  )
  const preservedEmptyProjectionDetails =
    preservedEmptyDetailsProjectionFromBuildGroupDetails(buildGroupDetails)
  const supportedVisuals = sliceBetween(
    holder,
    'bool WebContentsHolder::ApplySupportedLiveTabGroupVisualsFromExtensionDetails',
    'ClearTabGroupSidecarNonMetadataRecordsForSupportedLiveModel(',
  )
  const preservedVisuals = sliceBetween(
    holder,
    'void WebContentsHolder::StoreEmptyTabGroupSidecarFromLiveTabs',
    'RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs(',
  )
  const preservedModelCapture = sliceBetween(
    preservedVisuals,
    'WebContentsHolder* live_holder =',
    '  if (!live_holder)',
  )
  const clearPreservedRecord = sliceBetween(
    holder,
    'Preserved-empty record clear boundary for metadata preserve toggles',
    'void WebContentsHolder::ClearTabGroupSidecarUnsupportedLiveDisplayRecord',
  )
  const clearUnsupportedLiveDisplayRecord = sliceBetween(
    holder,
    'Unsupported-live display record clear boundary for supported-live cleanup',
    'Removed-event payload record clear boundary for supported-live cleanup',
  )
  const clearRemovedEventRecord = sliceBetween(
    holder,
    'Removed-event payload record clear boundary for supported-live cleanup',
    'Shared read-only reachability gate for unsupported-live sidecar staging',
  )
  const clearSupportedLiveModelRecords = sliceBetween(
    holder,
    'Supported-live cleanup fanout for update and explicit clear paths',
    'void WebContentsHolder::ClearSupportedLiveTabGroupSidecarNonMetadataRecords',
  )
  const clearSupported = sliceBetween(
    holder,
    'Group-id supported-live cleanup boundary for restore and prune callers',
    'bool WebContentsHolder::TabGroupHasLiveTabs',
  )
  const supportedLiveRecordPrune = sliceBetween(
    holder,
    'Boolean supported-live cleanup/fallback decision boundary',
    'void WebContentsHolder::EnsureTabGroup',
  )
  const updateGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::UpdateTabGroup',
    'bool WebContentsHolder::MoveTabGroup',
  )
  const createTab = sliceBetween(
    holder,
    'int32_t WebContentsHolder::Create(',
    'std::unique_ptr<content::MediaStreamUI>\nWebContentsHolder::CreateDisplayMediaStreamUI',
  )
  const restore = sliceBetween(
    holder,
    'WebContentsHolder::RestoreWindowSession(',
    'WebContentsHolder::ExtensionTabDetails BuildExtensionTabDetailsForHolder',
  )
  const createEmptyGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::CreateEmptyTabGroup',
    'bool WebContentsHolder::UngroupTabs',
  )
  const groupTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::GroupTabs',
    'bool WebContentsHolder::CreateEmptyTabGroup',
  )

  assert.match(header, /struct TabGroupSidecarEntry/)
  assert.match(sidecarEntry, /int32_t preserved_empty_window_id = -1/)
  assert.match(sidecarEntry, /raw_ptr<content::BrowserContext> preserved_empty_browser_context = nullptr/)
  assert.match(sidecarEntry, /int32_t removed_event_window_id = -1/)
  assert.match(sidecarEntry, /raw_ptr<content::BrowserContext> removed_event_browser_context = nullptr/)
  assert.doesNotMatch(sidecarEntry, /int32_t fallback_window_id = -1/)
  assert.doesNotMatch(sidecarEntry, /raw_ptr<content::BrowserContext> fallback_browser_context = nullptr/)
  assert.doesNotMatch(sidecarEntry, /int32_t window_id = -1/)
  assert.doesNotMatch(sidecarEntry, /raw_ptr<content::BrowserContext> browser_context = nullptr/)
  assert.match(sidecarEntry, /std::optional<bool> preserved_empty_collapsed/)
  assert.match(sidecarEntry, /std::optional<std::string> preserved_empty_color/)
  assert.match(sidecarEntry, /std::optional<std::string> preserved_empty_title/)
  assert.match(sidecarEntry, /std::optional<bool> unsupported_live_display_collapsed/)
  assert.match(sidecarEntry, /std::optional<std::string> unsupported_live_display_color/)
  assert.match(sidecarEntry, /std::optional<std::string> unsupported_live_display_title/)
  assert.match(sidecarEntry, /bool unsupported_live_display_record = false/)
  assert.match(sidecarEntry, /std::optional<bool> removed_event_collapsed/)
  assert.match(sidecarEntry, /std::optional<std::string> removed_event_color/)
  assert.match(sidecarEntry, /std::optional<std::string> removed_event_title/)
  assert.match(sidecarEntry, /bool explicit_preserve_when_empty = false/)
  assert.doesNotMatch(sidecarEntry, /bool preserve_when_empty = false/)
  assert.match(sidecarEntry, /std::optional<int32_t> preserved_empty_order_index/)
  assert.match(sidecarEntry, /std::optional<int32_t> unsupported_live_display_order_index/)
  assert.doesNotMatch(sidecarEntry, /unsupported_display_(?:collapsed|color|title|order_index)/)
  assert.doesNotMatch(sidecarEntry, /std::optional<bool> collapsed/)
  assert.doesNotMatch(sidecarEntry, /std::optional<std::string> color/)
  assert.doesNotMatch(sidecarEntry, /std::optional<std::string> title/)
  assert.doesNotMatch(sidecarEntry, /std::optional<int32_t> order_index/)
  assert.match(header, /TabGroupSidecarById/)
  assert.doesNotMatch(header, /struct UnsupportedLiveTabGroupDisplayFallbackEntry/)
  assert.doesNotMatch(
    header,
    /static UnsupportedLiveTabGroupDisplayFallbackEntry\s+UnsupportedLiveTabGroupDisplayFallbackEntryFromSidecarSnapshot/,
  )
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupDisplayFallbackEntryFromSidecarSnapshot/)
  assert.match(header, /Supported-live extension visual writes go through TabGroupModel only/)
  assert.ok(
    countMatches(holder, /ApplySupportedLiveTabGroupVisualsFromExtensionDetails\(/g) >= 4,
    'supported-live visual helper should remain shared by create, restore, and update callers',
  )
  assert.match(header, /ApplyTabGroupSidecarPreservedEmptyVisuals/)
  assert.doesNotMatch(header, /struct RemovedEventPayloadVisuals/)
  assert.match(header, /StageUnsupportedLiveTabGroupSidecarRemovedEventPayload/)
  assert.doesNotMatch(header, /PreservedEmptyTabGroupDetailsProjection/)
  assert.doesNotMatch(header, /ApplyPreservedEmptyTabGroupDetailsProjectionToDetails/)
  assert.doesNotMatch(header, /BuildPreservedEmptyTabGroupDetailsFromProjection/)
  assert.doesNotMatch(header, /ApplyPreservedEmptyTabGroupSidecarDisplayToDetails/)
  assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header)
  assert.match(
    header,
    /struct UnsupportedLiveTabGroupDetailsOwnerProjection \{[^}]*int32_t window_id = -1;[^}]*raw_ptr<content::BrowserContext> browser_context = nullptr;[^}]*\};/,
  )
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupDetailsOwnerProjectionFromLiveHolder/)
  assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupSidecarDisplayFallbackToDetails/)
  assert.match(
    header,
    /Compatibility for unsupported-live details read before a sidecar exists[\s\S]*require an explicit display[\s\S]*cannot masquerade as pre-sidecar/,
  )
  assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header)
  assert.doesNotMatch(header, /ProjectUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromSidecarSnapshot/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromPreSidecarDisplayFallback/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromAvailableFallback/)
  assert.doesNotMatch(header, /ExtensionTabGroupDetails[\s\S]*ProjectUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry/)
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupDisplayFallbackHolder/)
  assert.doesNotMatch(header, /BuildPreservedEmptyTabGroupDetailsFromAvailableSidecar/)
  assert.doesNotMatch(header, /BuildTabGroupDetailsFromAvailableSources/)
  assert.doesNotMatch(header, /DefaultUnsupportedLiveTabGroupSidecarDisplayFallbackEntry/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromDefaultDisplayFallback/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromSidecar\(/)
  assert.match(header, /TabGroupSidecarHasUnsupportedLiveDisplayRecord/)
  assert.doesNotMatch(header, /struct UnsupportedLiveTabGroupDisplayFallbackRecordUpdate/)
  assert.match(header, /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord/)
  assert.match(header, /Multi-caller unsupported-live display fallback boundary for create/)
  assert.match(header, /restore,[\s\S]*order refresh,[\s\S]*update,[\s\S]*legacy move paths/)
  assert.match(header, /unsupported-live reachability gating/)
  assert.match(header, /explicit display-record marking/)
  assert.match(header, /empty-color filtering/)
  assert.match(header, /sparse visual\/order-only writes/)
  assert.match(
    header,
    /Supported[\s\S]*cleanup,[\s\S]*preserved-empty,[\s\S]*removed-event,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside it/,
  )
  assert.doesNotMatch(header, /StageUnsupportedTabGroupSidecarDisplayFallbackRecord/)
  assert.doesNotMatch(header, /FirstUnsupportedLiveTabGroupDisplayFallbackHolder/)
  assert.doesNotMatch(header, /ShouldStoreUnsupportedLiveTabGroupDisplayFallback/)
  assert.doesNotMatch(header, /StorePreservedEmptyTabGroupSidecarVisualsFromModel/)
  assert.match(header, /Empty-transition capture writes supported-model visuals directly/)
  assert.match(header, /ClearTabGroupSidecarPreservedEmptyRecord/)
  assert.match(header, /Preserved-empty record clear boundary/)
  assert.match(header, /metadata preserve toggles[\s\S]*supported-live cleanup fanout/)
  assert.match(
    header,
    /owns null guarding[\s\S]*clears only[\s\S]*preserved-empty visual,[\s\S]*order,[\s\S]*owner fields[\s\S]*preserving[\s\S]*Sol metadata,[\s\S]*unsupported-live display,[\s\S]*removed-event payload,[\s\S]*details,[\s\S]*supported-model paths/i,
  )
  assert.match(header, /ClearTabGroupSidecarUnsupportedLiveDisplayRecord/)
  assert.match(header, /Unsupported-live display record clear boundary/)
  assert.match(header, /supported-live cleanup[\s\S]*explicit cleanup/)
  assert.match(
    header,
    /null-guarded fanout[\s\S]*only preserved-empty,[\s\S]*unsupported-live display,[\s\S]*removed-event[\s\S]*Direct sidecar writes,[\s\S]*staging,[\s\S]*details,[\s\S]*supported-model writes stay outside it/i,
  )
  assert.match(header, /ClearTabGroupSidecarRemovedEventPayloadRecord/)
  assert.match(header, /Removed-event payload record clear boundary/)
  assert.match(header, /supported-live cleanup[\s\S]*explicit cleanup/)
  assert.match(
    header,
    /owns null guarding[\s\S]*clears only[\s\S]*removed-event visual[\s\S]*owner fields[\s\S]*preserving[\s\S]*Sol[\s\S]*metadata,[\s\S]*preserved-empty,[\s\S]*unsupported-live display,[\s\S]*details,[\s\S]*supported-model paths/i,
  )
  assert.match(header, /ClearTabGroupSidecarNonMetadataRecordsForSupportedLiveModel/)
  assert.match(header, /ClearSupportedLiveTabGroupSidecarNonMetadataRecords/)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupSidecarFallbackVisuals/)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupSidecarDisplayFallbackVisuals/)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupSidecarDisplayFallbackOrder/)
  assert.doesNotMatch(header, /ApplyUnsupportedTabGroupSidecarDisplayFallbackOrder/)
  assert.doesNotMatch(header, /ApplyTabGroupSidecarFallbackVisuals/)
  assert.doesNotMatch(header, /ClearTabGroupSidecarLiveVisualOrder/)
  assert.doesNotMatch(header, /ClearSupportedLiveTabGroupSidecarVisualOrder/)
  assert.doesNotMatch(header, /TabGroupMetadataById/)
  assert.doesNotMatch(header, /struct TabGroupEntry/)
  assert.doesNotMatch(header, /ResolveStaleUnsupportedLiveTabGroupSidecarDisplayFallbackOrderIndex/)
  assert.doesNotMatch(holder, /ApplyTabGroupSidecarFallbackVisuals/)
  assert.doesNotMatch(holder, /ClearTabGroupSidecarLiveVisualOrder/)
  assert.doesNotMatch(holder, /ClearSupportedLiveTabGroupSidecarVisualOrder/)
  assert.doesNotMatch(holder, /ResolveStaleUnsupportedLiveTabGroupSidecarDisplayFallbackOrderIndex/)

  assert.match(supportedGroupDetails, /ApplyTabGroupVisualDataToExtensionDetails\([\s\S]*\/\*preserve_empty_title=\*\/false/)
  assert.match(supportedGroupDetails, /details\.metadata_json = metadata_json/)
  assert.doesNotMatch(supportedGroupDetails, /sidecar\./)
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupResolvedContext/)
  assert.match(header, /ResolveUnsupportedLiveTabGroupDetailsOwnerProjection/)
  assertNoGenericTabGroupDetailsAvailableSource(header)
  assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header)
  assert.doesNotMatch(header, /IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate/)
  assert.doesNotMatch(holder, /IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate/)
  assertUnsupportedLiveOwnerProjectionResolver(unsupportedDisplayProjectionSource)
  assertInlineTabGroupDetailsSourceOrder(buildGroupDetails)
  assertPreservedEmptyDetailsProjection(preservedEmptyProjectionDetails)
  assertInlineTabGroupDetailsSourceOrder(buildGroupDetails)
  assert.doesNotMatch(buildGroupDetails, /TabGroupSidecarEntry default_metadata_entry|metadata_sidecar/)
  assert.doesNotMatch(buildGroupDetails, /TabGroupSidecarEntry default_entry/)
  assert.doesNotMatch(buildGroupDetails, /default_unsupported_live_display_entry/)
  assert.doesNotMatch(buildGroupDetails, /FirstUnsupportedLiveTabGroupDisplayFallbackHolder\(group_id\)/)
  assert.doesNotMatch(buildGroupDetails, /BuildUnsupportedLiveTabGroupDetailsFromSidecarSnapshot\(/)
  assert.doesNotMatch(buildGroupDetails, /BuildUnsupportedLiveTabGroupDetailsFromPreSidecarDisplayFallback\(/)
  assert.doesNotMatch(buildGroupDetails, /BuildUnsupportedLiveTabGroupDetailsFromSidecar\(/)
  assert.doesNotMatch(buildGroupDetails, /BuildPreservedEmptyTabGroupDetailsFromSidecar\(/)
  assert.doesNotMatch(buildGroupDetails, /if \(!sidecar_snapshot\)/)
  assert.doesNotMatch(buildGroupDetails, /FirstLiveHolderForTabGroupFromHolderFallback\(group_id\)/)
  assert.doesNotMatch(buildGroupDetails, /BuildSidecarBackedTabGroupDetails/)
  assert.doesNotMatch(buildGroupDetails, /sidecar\.collapsed/)
  assert.doesNotMatch(buildGroupDetails, /sidecar\.color/)
  assert.doesNotMatch(buildGroupDetails, /sidecar\.order_index/)
  assert.doesNotMatch(buildGroupDetails, /sidecar\.preserved_empty_order_index/)
  assert.doesNotMatch(buildGroupDetails, /sidecar\.unsupported_live_display_order_index/)

  assert.match(supportedVisuals, /if \(group_id < 0 \|\| !embedder\)\s*return false/)
  assert.match(supportedVisuals, /TabStripGroupIdFromNativeGroupId\(group_id\)/)
  assert.match(supportedVisuals, /GetSupportedTabStripModelForEmbedder\(\s*embedder\)/)
  assert.match(supportedVisuals, /tab_strip_model->group_model\(\)->ContainsTabGroup\(\*native_group_id\)/)
  assert.match(supportedVisuals, /tab_strip_model->group_model\(\)->GetTabGroup\(\*native_group_id\)/)
  assert.match(supportedVisuals, /collapsed\.value_or\(visual_data\.is_collapsed\(\)\)/)
  assert.match(supportedVisuals, /color && !color->empty\(\) \? \*color\s*: TabGroupColorIdToString\(visual_data\.color\(\)\)/)
  assert.match(supportedVisuals, /next_title = base::UTF16ToUTF8\(visual_data\.title\(\)\)/)
  assert.match(supportedVisuals, /tab_strip_model->ChangeTabGroupVisuals/)
  assert.match(supportedVisuals, /TabGroupVisualDataFromExtensionDetails\(\s*next_collapsed,\s*next_color,\s*next_title\)/)
  assert.match(supportedVisuals, /return true/)
  assert.doesNotMatch(
    supportedVisuals,
    /FindTabGroupSidecarEntry|EnsureTabGroupSidecarEntry|entry->|metadata\.|updated_metadata|preserved_empty_|unsupported_live_display_|removed_event_|StageUnsupported|ApplyTabGroupSidecar|ClearTabGroupSidecar|PruneSupportedLiveTabGroupSidecarNonMetadataRecords|FirstTabOrderIndexForGroup|Build[A-Za-z]*TabGroupDetails/,
  )

  assert.match(preservedModelCapture, /FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)/)
  assert.match(
    preservedModelCapture,
    /IsTabStripModelAuthoritativeForEmbedder\(\s*live_holder->embedder_web_contents\(\)\)/,
  )
  assert.match(
    preservedModelCapture,
    /ClearTabGroupSidecarPreservedEmptyRecord\(entry\);\s*return;/,
  )
  assert.match(
    preservedModelCapture,
    /GetSupportedTabStripModelForEmbedder\(\s*live_holder->embedder_web_contents\(\)\)/,
  )
  assert.match(preservedModelCapture, /tab_strip_model->group_model\(\)->ContainsTabGroup\(\*native_group_id\)/)
  assert.match(preservedModelCapture, /tab_strip_model->group_model\(\)->GetTabGroup\(\*native_group_id\)/)
  assert.match(preservedModelCapture, /entry->preserved_empty_collapsed = visual_data\.is_collapsed\(\)/)
  assert.match(preservedModelCapture, /entry->preserved_empty_color =\s*TabGroupColorIdToString\(visual_data\.color\(\)\)/)
  assert.match(preservedModelCapture, /entry->preserved_empty_title = base::UTF16ToUTF8\(visual_data\.title\(\)\)/)
  assert.doesNotMatch(
    preservedModelCapture,
    /unsupported_live_display_|removed_event_|ApplyTabGroupSidecarPreservedEmptyOwner|ApplyPreservedEmptyTabGroupSidecarOrderIndex|FirstLiveHolderForTabGroupFromHolderFallback|Build[A-Za-z]*TabGroupDetails/,
  )

  assert.match(clearPreservedRecord, /Preserved-empty record clear boundary/)
  assert.match(clearPreservedRecord, /metadata preserve toggles[\s\S]*supported-live cleanup fanout/)
  assert.match(
    clearPreservedRecord,
    /owns null guarding[\s\S]*clears only[\s\S]*preserved-empty visual,[\s\S]*order,[\s\S]*owner fields[\s\S]*preserving[\s\S]*Sol metadata,[\s\S]*unsupported-live display,[\s\S]*removed-event payload,[\s\S]*details,[\s\S]*supported-model paths/i,
  )
  assert.match(clearPreservedRecord, /if \(!entry\)\s*return/)
  assert.match(clearPreservedRecord, /entry->preserved_empty_collapsed\.reset\(\)/)
  assert.match(clearPreservedRecord, /entry->preserved_empty_color\.reset\(\)/)
  assert.match(clearPreservedRecord, /entry->preserved_empty_title\.reset\(\)/)
  assert.match(clearPreservedRecord, /entry->preserved_empty_order_index\.reset\(\)/)
  assert.match(clearPreservedRecord, /entry->preserved_empty_window_id = -1/)
  assert.match(clearPreservedRecord, /entry->preserved_empty_browser_context = nullptr/)
  assert.equal(
    countMatches(holder, /ClearTabGroupSidecarPreservedEmptyRecord\(/g),
    4,
    'preserved-empty clear should include the authoritative-model rejection in addition to the existing cleanup callers',
  )
  assert.doesNotMatch(
    clearPreservedRecord,
    /unsupported_live_display_|removed_event_|metadata_json|explicit_preserve_when_empty|preserve_when_empty|ApplyTabGroupSidecarSolMetadata|StageUnsupported|ApplyTabGroupSidecarPreservedEmptyVisuals|ApplyPreservedEmptyTabGroupSidecarOrderIndex|ApplyTabGroupSidecarPreservedEmptyOwner|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ChangeTabGroupVisuals/,
  )
  assert.match(clearUnsupportedLiveDisplayRecord, /Unsupported-live display record clear boundary/)
  assert.match(clearUnsupportedLiveDisplayRecord, /supported-live cleanup[\s\S]*explicit cleanup/)
  assert.match(
    clearUnsupportedLiveDisplayRecord,
    /owns null guarding[\s\S]*clears only[\s\S]*unsupported-live display visual,[\s\S]*order,[\s\S]*display-record fields[\s\S]*preserving[\s\S]*Sol metadata,[\s\S]*preserved-empty,[\s\S]*removed-event payload,[\s\S]*details,[\s\S]*supported-model paths/i,
  )
  assert.match(clearUnsupportedLiveDisplayRecord, /if \(!entry\)\s*return/)
  assert.match(clearUnsupportedLiveDisplayRecord, /entry->unsupported_live_display_collapsed\.reset\(\)/)
  assert.match(clearUnsupportedLiveDisplayRecord, /entry->unsupported_live_display_color\.reset\(\)/)
  assert.match(clearUnsupportedLiveDisplayRecord, /entry->unsupported_live_display_title\.reset\(\)/)
  assert.match(clearUnsupportedLiveDisplayRecord, /entry->unsupported_live_display_record = false/)
  assert.match(clearUnsupportedLiveDisplayRecord, /entry->unsupported_live_display_order_index\.reset\(\)/)
  assert.equal(
    countMatches(holder, /ClearTabGroupSidecarUnsupportedLiveDisplayRecord\(/g),
    2,
    'unsupported-live display clear should keep one helper definition plus the supported-live cleanup fanout caller serving explicit clear paths',
  )
  assert.doesNotMatch(
    clearUnsupportedLiveDisplayRecord,
    /preserved_empty_|removed_event_|metadata_json|explicit_preserve_when_empty|preserve_when_empty|StageUnsupported|ApplyTabGroupSidecar|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ChangeTabGroupVisuals/,
  )
  assert.match(clearRemovedEventRecord, /Removed-event payload record clear boundary/)
  assert.match(clearRemovedEventRecord, /supported-live cleanup[\s\S]*explicit cleanup/)
  assert.match(
    clearRemovedEventRecord,
    /owns null guarding[\s\S]*clears only[\s\S]*removed-event visual[\s\S]*owner[\s\S]*fields[\s\S]*preserving[\s\S]*Sol[\s\S]*metadata,[\s\S]*preserved-empty,[\s\S]*unsupported-live[\s\S]*display,[\s\S]*details,[\s\S]*supported-model paths/i,
  )
  assert.match(clearRemovedEventRecord, /if \(!entry\)\s*return/)
  assert.match(clearRemovedEventRecord, /entry->removed_event_collapsed\.reset\(\)/)
  assert.match(clearRemovedEventRecord, /entry->removed_event_color\.reset\(\)/)
  assert.match(clearRemovedEventRecord, /entry->removed_event_title\.reset\(\)/)
  assert.match(clearRemovedEventRecord, /entry->removed_event_window_id = -1/)
  assert.match(clearRemovedEventRecord, /entry->removed_event_browser_context = nullptr/)
  assert.equal(
    countMatches(holder, /ClearTabGroupSidecarRemovedEventPayloadRecord\(/g),
    2,
    'removed-event payload clear should keep one helper definition plus the supported-live cleanup fanout caller serving explicit clear paths',
  )
  assert.doesNotMatch(
    clearRemovedEventRecord,
    /preserved_empty_|unsupported_live_display_|metadata_json|explicit_preserve_when_empty|preserve_when_empty|StageUnsupported|ApplyTabGroupSidecar|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ChangeTabGroupVisuals/,
  )
  assert.match(header, /Update and explicit clear paths share this null-guarded fanout/)
  assert.match(header, /calls[\s\S]*only preserved-empty,[\s\S]*unsupported-live display,[\s\S]*removed-event[\s\S]*record-specific clear helpers/i)
  assert.match(
    header,
    /Direct sidecar writes,[\s\S]*staging,[\s\S]*details,[\s\S]*supported-model writes stay outside/,
  )
  assert.ok(
    countMatches(holder, /ClearTabGroupSidecarNonMetadataRecordsForSupportedLiveModel\(/g) === 3,
    'supported-live sidecar cleanup should keep one helper definition plus group-id wrapper and update callers in native source',
  )
  assert.match(clearSupportedLiveModelRecords, /Supported-live cleanup fanout for update and explicit clear paths/)
  assert.match(clearSupportedLiveModelRecords, /owns[\s\S]*null guarding/)
  assert.match(clearSupportedLiveModelRecords, /keep only Sol metadata in the sidecar/)
  assert.match(
    clearSupportedLiveModelRecords,
    /calls[\s\S]*only preserved-empty,[\s\S]*unsupported-live display,[\s\S]*removed-event[\s\S]*record-specific clear helpers/i,
  )
  assert.match(
    clearSupportedLiveModelRecords,
    /Direct[\s\S]*sidecar writes,[\s\S]*staging,[\s\S]*details,[\s\S]*supported-model writes stay outside[\s\S]*this fanout/,
  )
  assert.match(clearSupportedLiveModelRecords, /if \(!entry\)\s*return/)
  assert.match(clearSupportedLiveModelRecords, /ClearTabGroupSidecarPreservedEmptyRecord\(entry\)/)
  assert.match(clearSupportedLiveModelRecords, /ClearTabGroupSidecarUnsupportedLiveDisplayRecord\(entry\)/)
  assert.match(clearSupportedLiveModelRecords, /ClearTabGroupSidecarRemovedEventPayloadRecord\(entry\)/)
  assert.doesNotMatch(clearSupportedLiveModelRecords, /entry->/)
  assert.doesNotMatch(
    clearSupportedLiveModelRecords,
    /metadata_json|explicit_preserve_when_empty|preserve_when_empty|StageUnsupported|ApplyTabGroupSidecar|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ChangeTabGroupVisuals/,
  )
  assert.match(header, /Group-id supported-live cleanup boundary for restore and prune callers/)
  assert.match(header, /sidecar lookup[\s\S]*supported-model host guard/)
  assert.match(header, /entry-level record-specific cleanup fanout/)
  assert.match(
    header,
    /Direct sidecar writes,[\s\S]*fallback staging,[\s\S]*preserved-empty staging,[\s\S]*metadata writes,[\s\S]*details,[\s\S]*supported-model writes stay outside/,
  )
  assert.match(header, /Order-only unsupported-live refresh boundary for create fallback/)
  assert.match(header, /holder-fallback false branches/)
  assert.match(header, /owns[\s\S]*sidecar lookup[\s\S]*first-live-order[\s\S]*resolution/)
  assert.match(header, /skips staging[\s\S]*sidecar[\s\S]*order index[\s\S]*missing/)
  assert.match(header, /delegates[\s\S]*sparse order-only write[\s\S]*unsupported-live display[\s\S]*staging helper/)
  assert.match(
    header,
    /Direct sidecar writes,[\s\S]*supported cleanup,[\s\S]*metadata,[\s\S]*details,[\s\S]*preserved-empty,[\s\S]*removed-event[\s\S]*writes stay outside/,
  )
  assert.match(header, /Boolean supported-live cleanup\/fallback decision boundary/)
  assert.match(header, /Shared read-only order-index resolver for details,[\s\S]*restore fallback/)
  assert.match(header, /preserved-empty capture,[\s\S]*unsupported refresh,[\s\S]*update staging/)
  assert.match(header, /returns[\s\S]*nullopt[\s\S]*invalid[\s\S]*group ids/)
  assert.match(header, /resolves supported[\s\S]*TabGroupModel[\s\S]*first/)
  assert.match(header, /filters legacy\/stale[\s\S]*holder-order fallback[\s\S]*liveness,[\s\S]*group id,[\s\S]*embedder/)
  assert.match(header, /delegates vector[\s\S]*projection[\s\S]*TabOrderIndexForWebContentsId/)
  assert.match(header, /sidecar writes,[\s\S]*staging,[\s\S]*metadata,[\s\S]*details[\s\S]*supported-model writes[\s\S]*caller-specific helpers/)
  assert.match(header, /Read-only live-order vector projection shared by group-order fallback/)
  assert.match(header, /performs only std::find\/std::distance/)
  assert.match(header, /owns missing-id nullopt semantics/)
  assert.match(header, /model[\s\S]*mutation[\s\S]*holder-fallback callers/)
  assert.match(header, /owns[\s\S]*supported[\s\S]*TabGroupModel host[\s\S]*existence signal/)
  assert.match(header, /delegates[\s\S]*true-branch cleanup[\s\S]*only[\s\S]*group-id[\s\S]*wrapper/)
  assert.match(header, /leaves[\s\S]*false-branch unsupported-live[\s\S]*display-order refresh[\s\S]*callers/)
  assert.match(
    header,
    /Direct sidecar writes,[\s\S]*staging,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside/,
  )
  assert.equal(
    countMatches(holder, /RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs\(/g),
    6,
    'unsupported-live order refresh should keep one helper definition plus create fallback and remaining holder-fallback branch callers',
  )
  assert.equal(
    countMatches(holder, /ClearSupportedLiveTabGroupSidecarNonMetadataRecords\(/g),
    3,
    'group-id supported-live cleanup should keep one wrapper definition plus restore and prune callers',
  )
  assert.match(clearSupported, /Group-id supported-live cleanup boundary for restore and prune callers/)
  assert.match(
    clearSupported,
    /owns[\s\S]*sidecar lookup[\s\S]*supported-model host guarding/,
  )
  assert.match(clearSupported, /delegating[\s\S]*only[\s\S]*entry-level record-specific cleanup fanout/)
  assert.match(
    clearSupported,
    /Direct sidecar writes,[\s\S]*fallback[\s\S]*staging,[\s\S]*preserved-empty[\s\S]*staging,[\s\S]*metadata writes,[\s\S]*details,[\s\S]*supported-model writes stay outside this wrapper/,
  )
  assert.match(
    clearSupported,
    /if \(!entry \|\| !FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)\) \{\s*return;\s*\}/,
  )
  assert.match(clearSupported, /FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)/)
  assert.match(clearSupported, /FindTabGroupSidecarEntry\(group_id\)/)
  assert.match(clearSupported, /ClearTabGroupSidecarNonMetadataRecordsForSupportedLiveModel\(entry\)/)
  assert.doesNotMatch(clearSupported, /entry->/)
  assert.doesNotMatch(
    clearSupported,
    /metadata_json|explicit_preserve_when_empty|preserve_when_empty|preserved_empty_|unsupported_live_display_|removed_event_|StageUnsupported|ApplyTabGroupSidecar|ApplyPreservedEmpty|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ChangeTabGroupVisuals/,
  )
  assert.equal(
    countMatches(holder, /PruneSupportedLiveTabGroupSidecarNonMetadataRecords\(/g),
    22,
    'supported-live prune should keep one definition plus model-backed create, duplicate, mutation, bulk-move, and holder-fallback callers',
  )
  assert.match(supportedLiveRecordPrune, /Boolean supported-live cleanup\/fallback decision boundary/)
  assert.match(supportedLiveRecordPrune, /model-mutation[\s\S]*holder-fallback callers/)
  assert.match(supportedLiveRecordPrune, /owns[\s\S]*supported[\s\S]*TabGroupModel host[\s\S]*existence signal/)
  assert.match(supportedLiveRecordPrune, /delegates[\s\S]*true-branch cleanup[\s\S]*only[\s\S]*group-id[\s\S]*wrapper/)
  assert.match(supportedLiveRecordPrune, /leaves[\s\S]*false-branch unsupported-live display-order refresh[\s\S]*callers/)
  assert.match(
    supportedLiveRecordPrune,
    /Direct sidecar[\s\S]*writes,[\s\S]*staging,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside[\s\S]*this helper/,
  )
  assert.match(
    supportedLiveRecordPrune,
    /if \(!FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)\)\s*return false;\s*ClearSupportedLiveTabGroupSidecarNonMetadataRecords\(group_id\);\s*return true;/,
  )
  assert.doesNotMatch(supportedLiveRecordPrune, /FindTabGroupSidecarEntry|entry->|StageUnsupported|preserved_empty_|unsupported_live_display_|removed_event_|metadata_json|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ChangeTabGroupVisuals/)
  const bulkMoveTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabsToIndexWithTabStripModel(',
    'bool WebContentsHolder::SetPinnedWithTabStripModel(',
  )
  assert.match(
    bulkMoveTabs,
    /for \(int32_t affected_group_id : affected_group_ids\)\s*PruneSupportedLiveTabGroupSidecarNonMetadataRecords\(affected_group_id\);/,
    'bulk TabStripModel moves should prune supported-live sidecars after mirroring affected groups',
  )
  assert.equal(
    countMatches(
      holder,
      /if \(!PruneSupportedLiveTabGroupSidecarNonMetadataRecords\(group_id\)\) \{\s*RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs\(\s*group_id/g,
    ),
    4,
    'holder-fallback callers should branch from supported prune into unsupported display-order refresh',
  )

  assert.match(createTab, /ApplySupportedLiveTabGroupVisualsFromExtensionDetails\(\s*final_group_id/)
  assert.match(createTab, /PruneSupportedLiveTabGroupSidecarNonMetadataRecords\(final_group_id\)/)
  assert.match(
    createTab,
    /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(\s*final_group_id,\s*&metadata,\s*group_collapsed_override,\s*group_color,\s*group_title,\s*std::nullopt\)/,
  )
  assert.match(
    createTab,
    /RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs\(\s*final_group_id\s*\)/,
  )
  assert.doesNotMatch(createTab, /RefreshMixedBoundaryTabGroupSidecarRecordsFromLiveTabs\(/)
  assert.doesNotMatch(createTab, /!TabGroupHasSupportedModelHost\(final_group_id\)/)
  assert.doesNotMatch(createTab, /ApplyTabGroupSidecarPreservedEmptyVisuals/)
  assert.match(restore, /ApplyTabGroupSidecarPreservedEmptyVisuals\(\s*&metadata/)
  assert.match(createEmptyGroup, /ApplyTabGroupSidecarPreservedEmptyVisuals\(&metadata/)

  assert.match(updateGroup, /bool has_supported_model_host = false/)
  assert.match(updateGroup, /bool wrote_supported_model_visuals = false/)
  assert.match(
    updateGroup,
    /const bool requested_supported_model_visuals =\s*collapsed\.has_value\(\) \|\| color\.has_value\(\) \|\| title\.has_value\(\)/,
  )
  assert.match(updateGroup, /const bool requested_sol_metadata = metadata_json\.has_value\(\)/)
  assert.match(updateGroup, /FirstLiveHolderForTabGroupFromSupportedModel\(group_id\)/)
  assert.match(updateGroup, /if \(!live_embedder\) \{[\s\S]*holder->group_id\(\) == group_id/)
  assert.ok(
    updateGroup.indexOf('FirstLiveHolderForTabGroupFromSupportedModel(group_id)') <
      updateGroup.indexOf('holder->group_id() == group_id'),
    'UpdateTabGroup should find supported live groups from the model before holder fallback group fields',
  )
  assert.match(updateGroup, /ApplySupportedLiveTabGroupVisualsFromExtensionDetails\(\s*group_id, live_embedder/)
  assert.match(updateGroup, /ClearTabGroupSidecarNonMetadataRecordsForSupportedLiveModel\(\s*&updated_metadata\)/)
  assert.ok(
    updateGroup.indexOf('ApplySupportedLiveTabGroupVisualsFromExtensionDetails') <
      updateGroup.indexOf('ClearTabGroupSidecarNonMetadataRecordsForSupportedLiveModel'),
    'UpdateTabGroup should write native visuals before clearing live sidecar fields',
  )
  assert.match(updateGroup, /else if \(live_embedder\)[\s\S]*StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(\s*group_id,\s*&updated_metadata,\s*collapsed,\s*color,\s*title,\s*FirstTabOrderIndexForGroup\(group_id\)\)/)
  assert.ok(
    updateGroup.indexOf('StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord(') <
        updateGroup.indexOf('*metadata = std::move(updated_metadata)'),
    'UpdateTabGroup should materialize unsupported live display order before rebuilding details from the sidecar',
  )
  assert.match(updateGroup, /else \{[\s\S]*ApplyTabGroupSidecarPreservedEmptyVisuals\(&updated_metadata/)

  assert.match(groupTabs, /GetTabGroupSidecarSnapshot\(group_id\)/)
  assert.match(groupTabs, /TabGroupVisualDataFromExtensionDetails\(\s*sidecar->preserved_empty_collapsed\.value_or\(false\),\s*sidecar->preserved_empty_color\.value_or\("grey"\)/)
})

test('fork tab group sidecar reads go through explicit query and snapshot helpers', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const header = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.h')
  const storage = sliceBetween(
    holder,
    'WebContentsHolder::TabGroupSidecarById() {',
    'WebContentsHolder::ExtensionTabDetails::ExtensionTabDetails()',
  )
  const sidecarHelpers = sliceBetween(
    holder,
    'WebContentsHolder::FindTabGroupSidecarEntry',
    'WebContentsHolder::SurfaceOwnerHistoryEntry::SurfaceOwnerHistoryEntry',
  )
  const preservedEmptyRecord = sliceBetween(
    holder,
    'bool WebContentsHolder::TabGroupSidecarHasPreservedEmptyRecord',
    'bool WebContentsHolder::TabGroupSidecarHasUnsupportedLiveDisplayRecord',
  )
  const unsupportedLiveDisplayRecord = sliceBetween(
    holder,
    'bool WebContentsHolder::TabGroupSidecarHasUnsupportedLiveDisplayRecord',
    'bool WebContentsHolder::TabGroupSidecarHasRemovedEventPayloadRecord',
  )
  const removedEventRecord = sliceBetween(
    holder,
    'bool WebContentsHolder::TabGroupSidecarHasRemovedEventPayloadRecord',
    'bool WebContentsHolder::TabGroupSidecarPreservesWhenEmpty',
  )
  const pruneStaleSidecars = sliceBetween(
    holder,
    'std::vector<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::PruneStaleTabGroupSidecars',
    'void WebContentsHolder::EraseTabGroupSidecar',
  )
  const createTab = sliceBetween(
    holder,
    'int32_t WebContentsHolder::Create(',
    'std::unique_ptr<content::MediaStreamUI>\nWebContentsHolder::CreateDisplayMediaStreamUI',
  )
  const buildGroupDetails = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::BuildTabGroupDetails(int32_t group_id)',
    'base::Value::Dict WebContentsHolder::BuildTabGroupValue',
  )
  const listGroups = sliceBetween(
    holder,
    'WebContentsHolder::GetExtensionTabGroupDetailsForBrowserContext',
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::GetExtensionTabGroupDetailsById',
  )
  const hasGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::HasTabGroup',
    'void WebContentsHolder::PruneEmptyTabGroups',
  )
  const pruneGroups = sliceBetween(
    holder,
    'void WebContentsHolder::PruneEmptyTabGroups',
    'bool WebContentsHolder::GroupTabs',
  )
  const groupTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::GroupTabs',
    'bool WebContentsHolder::CreateEmptyTabGroup',
  )
  const updateGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::UpdateTabGroup',
    'bool WebContentsHolder::MoveTabGroup',
  )
  const moveGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroup(',
    'bool WebContentsHolder::DeleteTabGroup',
  )
  const deleteGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::DeleteTabGroup',
    'content::WebContents* WebContentsHolder::EmbedderForExtensionWindowId',
  )

  assert.match(header, /FindTabGroupSidecarEntry/)
  assert.match(header, /EnsureTabGroupSidecarEntry/)
  assert.match(header, /GetTabGroupSidecarSnapshot/)
  assert.match(header, /GetPreservedEmptyTabGroupSidecarSnapshot/)
  assert.match(header, /TabGroupSidecarMetadataJsonOrEmpty/)
  assert.match(header, /PreservedEmptyTabGroupSidecarIdsForBrowserContext/)
  assert.match(header, /PreservedEmptyTabGroupSidecarOrderIndex/)
  assert.match(header, /TabGroupSidecarExists/)
  assert.doesNotMatch(header, /RemovedTabGroupDetailsProjection/)
  assert.doesNotMatch(header, /ResolveRemovedTabGroupDetailsProjectionFromSidecarSnapshot/)
  assert.doesNotMatch(header, /ApplyRemovedTabGroupDetailsProjectionToDetails/)
  assert.doesNotMatch(header, /BuildRemovedTabGroupDetailsFromProjection/)
  assert.doesNotMatch(header, /ApplyRemovedTabGroupSidecarDisplayPayloadToDetails/)
  assert.doesNotMatch(header, /BuildRemovedTabGroupDetailsFromSidecar/)
  assert.match(header, /PruneStaleTabGroupSidecars/)
  assert.match(header, /EraseTabGroupSidecar/)
  assert.match(header, /ClearTabGroupSidecars/)
  assert.match(header, /struct SupportedLiveTabGroupResolvedModelData/)
  assert.match(header, /raw_ptr<WebContentsHolder> live_holder = nullptr/)
  assert.match(header, /raw_ptr<const tab_groups::TabGroupVisualData> visual_data = nullptr/)
  assert.match(header, /int32_t model_index = -1/)
  assert.match(
    header,
    /ResolveSupportedLiveTabGroupModelData\(\s*int32_t group_id\);/,
  )
  assert.match(header, /ProjectSupportedLiveTabGroupDetailsFromResolvedModelData/)
  assert.match(
    header,
    /ProjectSupportedLiveTabGroupDetailsFromResolvedModelData\(\s*int32_t group_id,\s*WebContentsHolder\* live_holder,\s*const tab_groups::TabGroupVisualData& visual_data,\s*int32_t model_index,\s*const std::string& metadata_json\);/,
  )
  assert.doesNotMatch(
    header,
    /BuildSupportedLiveTabGroupDetailsFromAvailableModel\(\s*int32_t group_id,\s*const std::string& metadata_json\);/,
  )
  assert.match(header, /FirstLiveHolderForTabGroupFromHolderFallback/)
  assert.match(header, /TabGroupSidecarHasPreservedEmptyRecord/)
  assert.match(header, /TabGroupSidecarHasUnsupportedLiveDisplayRecord/)
  assert.match(header, /TabGroupSidecarHasRemovedEventPayloadRecord/)
  assert.doesNotMatch(header, /ProjectUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry/)
  assert.doesNotMatch(header, /ExtensionTabGroupDetails[\s\S]*ProjectUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromDisplayFallbackEntry/)
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupResolvedContext/)
  assert.match(header, /ResolveUnsupportedLiveTabGroupDetailsOwnerProjection/)
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupDisplayProjectionSource/)
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupDisplayFallbackEntryFromSidecarSnapshot/)
  assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromSidecarSnapshot/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromPreSidecarDisplayFallback/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromAvailableFallback/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromSidecar\(/)
  assert.doesNotMatch(header, /BuildPreservedEmptyTabGroupDetailsFromSidecar/)
  assert.doesNotMatch(
    header,
    /BuildPreservedEmptyTabGroupDetailsFromSidecar\(\s*int32_t group_id,\s*const TabGroupSidecarEntry& sidecar,\s*const std::string& metadata_json\);/,
  )
  assert.doesNotMatch(
    header,
    /BuildPreservedEmptyTabGroupDetailsFromAvailableSidecar\(\s*int32_t group_id,\s*const std::optional<TabGroupSidecarEntry>& sidecar_snapshot,\s*const std::string& metadata_json\);/,
  )
  assert.doesNotMatch(
    header,
    /BuildTabGroupDetailsFromAvailableSources\(\s*int32_t group_id,\s*const std::optional<TabGroupSidecarEntry>& sidecar_snapshot,\s*const std::string& metadata_json\);/,
  )
  assert.doesNotMatch(header, /BuildSidecarBackedTabGroupDetails/)

  assert.match(sidecarHelpers, /ApplyPreservedEmptyMetadataDefaultsToSidecar\(entry\)/)
  assert.match(sidecarHelpers, /ApplyPreservedEmptyMetadataDefaultsToSidecar\(&entry\)/)
  assert.match(sidecarHelpers, /return \*entry/)
  assert.match(sidecarHelpers, /TabGroupSidecarHasPreservedEmptyRecord\(\*snapshot\)/)
  assert.match(sidecarHelpers, /TabGroupSidecarMetadataJsonOrEmpty/)
  assert.match(sidecarHelpers, /if \(!sidecar_snapshot\)\s*return std::string\(\)/)
  assert.match(sidecarHelpers, /return sidecar_snapshot->metadata_json/)
  assert.match(sidecarHelpers, /TabGroupSidecarHasPreservedEmptyRecord\(entry\)/)
  assert.match(sidecarHelpers, /entry\.preserved_empty_browser_context != browser_context/)
  assert.match(sidecarHelpers, /TabGroupHasLiveTabs\(group_id\)/)
  assert.doesNotMatch(sidecarHelpers, /BuildRemovedTabGroupDetailsFromSidecar/)
  assert.doesNotMatch(
    sidecarHelpers,
    /ResolveRemovedTabGroupDetailsProjectionFromSidecarSnapshot|RemovedTabGroupDetailsProjection|BuildRemovedTabGroupDetailsFromProjection|BuildRemovedTabGroupDetailsFromSidecar/,
  )
  assert.match(preservedEmptyRecord, /entry\.preserved_empty_browser_context/)
  assert.match(preservedEmptyRecord, /entry\.preserved_empty_window_id >= 0/)
  assert.doesNotMatch(preservedEmptyRecord, /TabGroupSidecarPreservesWhenEmpty|preserve_when_empty|metadata_json|unsupported_live_display_|removed_event_/)
  assert.match(unsupportedLiveDisplayRecord, /entry\.unsupported_live_display_record/)
  assert.match(unsupportedLiveDisplayRecord, /entry\.unsupported_live_display_collapsed/)
  assert.match(unsupportedLiveDisplayRecord, /entry\.unsupported_live_display_color/)
  assert.match(unsupportedLiveDisplayRecord, /entry\.unsupported_live_display_title/)
  assert.match(unsupportedLiveDisplayRecord, /entry\.unsupported_live_display_order_index/)
  assert.doesNotMatch(unsupportedLiveDisplayRecord, /preserved_empty_|removed_event_|metadata_json/)
  assert.doesNotMatch(removedEventRecord, /TabGroupSidecarHasPreservedEmptyRecord/)
  assert.match(removedEventRecord, /entry\.removed_event_browser_context/)
  assert.match(removedEventRecord, /entry\.removed_event_window_id >= 0/)
  assert.doesNotMatch(removedEventRecord, /removed_event_(?:collapsed|color|title)|unsupported_live_display_|preserved_empty_(?:collapsed|color|title|order_index)|metadata_json/)
  assert.match(pruneStaleSidecars, /TabGroupSidecarHasPreservedEmptyRecord\(it->second\)/)
  assert.match(sidecarHelpers, /PruneStaleTabGroupSidecars/)
  assert.match(
    pruneStaleSidecars,
    /if \(TabGroupSidecarHasRemovedEventPayloadRecord\(it->second\) &&\s*it->second\.removed_event_browser_context\)/,
  )
  assert.match(pruneStaleSidecars, /ExtensionTabGroupDetails removed_group/)
  assert.match(pruneStaleSidecars, /removed_group\.group_id = it->first/)
  assert.match(
    pruneStaleSidecars,
    /removed_group\.window_id = it->second\.removed_event_window_id/,
  )
  assert.match(
    pruneStaleSidecars,
    /removed_group\.browser_context = it->second\.removed_event_browser_context/,
  )
  assert.match(
    pruneStaleSidecars,
    /removed_group\.collapsed =[\s\S]*it->second\.removed_event_collapsed\.value_or\(false\)/,
  )
  assert.match(pruneStaleSidecars, /removed_group\.color = it->second\.removed_event_color\.value_or\("grey"\)/)
  assert.match(pruneStaleSidecars, /removed_group\.title = it->second\.removed_event_title/)
  assert.match(pruneStaleSidecars, /removed_group\.metadata_json = it->second\.metadata_json/)
  assert.match(pruneStaleSidecars, /removed_groups\.push_back\(std::move\(removed_group\)\)/)
  assert.doesNotMatch(
    pruneStaleSidecars,
    /RemovedTabGroupDetailsProjection|ResolveRemovedTabGroupDetailsProjectionFromSidecarSnapshot|BuildRemovedTabGroupDetailsFromSidecar|BuildRemovedTabGroupDetailsFromProjection/,
  )
  assert.doesNotMatch(
    pruneStaleSidecars,
    /preserved_empty_(?:collapsed|color|title|order_index)|unsupported_live_display_|FirstTabOrderIndexForGroup/,
  )
  assert.ok(
    pruneStaleSidecars.indexOf('TabGroupSidecarHasPreservedEmptyRecord(it->second)') <
      pruneStaleSidecars.indexOf('TabGroupSidecarHasRemovedEventPayloadRecord(it->second)') &&
      pruneStaleSidecars.indexOf('removed_groups.push_back(std::move(removed_group))') <
        pruneStaleSidecars.indexOf('TabGroupSidecarById().erase(it)'),
    'stale sidecar pruning should resolve and project removed-event payloads after preserved-empty keep checks and before erase',
  )
  assert.ok(
    pruneStaleSidecars.indexOf('removed_group.metadata_json = it->second.metadata_json') <
      pruneStaleSidecars.indexOf('TabGroupSidecarById().erase(it)'),
    'stale sidecar pruning should snapshot the removal event payload before erase',
  )

  assert.match(createTab, /PreservedEmptyTabGroupSidecarOrderIndex\(final_group_id\)/)
  assert.match(createTab, /EnsureTabGroupSidecarEntry\(final_group_id\)/)
  assert.match(buildGroupDetails, /GetTabGroupSidecarSnapshot\(group_id\)/)
  assert.doesNotMatch(buildGroupDetails, /TabGroupSidecarById\(\)/)
  assertInlineTabGroupDetailsSourceOrder(buildGroupDetails)
  assert.doesNotMatch(buildGroupDetails, /TabGroupSidecarEntry default_metadata_entry|metadata_sidecar/)
  assert.doesNotMatch(buildGroupDetails, /BuildUnsupportedLiveTabGroupDetailsFromSidecarSnapshot\(/)
  assert.doesNotMatch(buildGroupDetails, /BuildUnsupportedLiveTabGroupDetailsFromPreSidecarDisplayFallback\(/)
  assert.doesNotMatch(buildGroupDetails, /BuildUnsupportedLiveTabGroupDetailsFromSidecar\(/)
  assert.doesNotMatch(buildGroupDetails, /BuildPreservedEmptyTabGroupDetailsFromSidecar\(/)
  assert.doesNotMatch(buildGroupDetails, /if \(!sidecar_snapshot\)/)
  assert.doesNotMatch(buildGroupDetails, /BuildSidecarBackedTabGroupDetails/)
  assert.match(listGroups, /PreservedEmptyTabGroupSidecarIdsForBrowserContext\(browser_context\)/)
  assert.doesNotMatch(listGroups, /TabGroupSidecarById\(\)/)
  assert.match(hasGroup, /TabGroupSidecarExists\(group_id\)/)
  assert.match(groupTabs, /PreservedEmptyTabGroupSidecarOrderIndex\(group_id\)/)
  assert.match(groupTabs, /GetTabGroupSidecarSnapshot\(group_id\)/)
  assert.doesNotMatch(groupTabs, /TabGroupSidecarById\(\)/)
  assert.match(updateGroup, /FindTabGroupSidecarEntry\(group_id\)/)
  assert.doesNotMatch(updateGroup, /TabGroupSidecarById\(\)/)
  assert.match(moveGroup, /GetPreservedEmptyTabGroupSidecarSnapshot\(group_id\)/)
  assert.match(moveGroup, /ApplyPreservedEmptyTabGroupSidecarOrderIndex\(\s*FindTabGroupSidecarEntry\(group_id\),/)
  assert.match(moveGroup, /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(\s*group_id,\s*FindTabGroupSidecarEntry\(group_id\),\s*std::nullopt,\s*std::nullopt,\s*std::nullopt,\s*clamped_index\)/)
  assert.doesNotMatch(moveGroup, /TabGroupSidecarById\(\)/)
  assert.match(deleteGroup, /EraseTabGroupSidecar\(group_id\)/)
  assert.doesNotMatch(deleteGroup, /TabGroupSidecarById\(\)/)
  assert.match(pruneGroups, /PruneStaleTabGroupSidecars\(live_group_ids\)/)
  assert.doesNotMatch(pruneGroups, /TabGroupSidecarById\(\)/)

  const nonHelperSource = holder
    .replace(storage, '')
    .replace(sidecarHelpers, '')
  assert.doesNotMatch(nonHelperSource, /TabGroupSidecarById\(\)/)
})

test('fork tab group sidecar metadata and removed-event payload writes go through explicit helper APIs', () => {
  const holder = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc')
  const header = readWorkspaceFile('electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.h')
  const solMetadata = sliceBetween(
    holder,
    'void WebContentsHolder::ApplyTabGroupSidecarSolMetadata',
    'void WebContentsHolder::ApplyTabGroupSidecarPreservedEmptyOwner',
  )
  const preservedOwner = sliceBetween(
    holder,
    'Multi-caller preserved-empty owner boundary for restore',
    'void WebContentsHolder::ClearTabGroupSidecarPreservedEmptyRecord',
  )
  const unsupportedSidecarStageGate = sliceBetween(
    holder,
    'CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder(',
    'bool WebContentsHolder::StageUnsupportedLiveTabGroupSidecarRemovedEventPayload',
  )
  const unsupportedLiveOwner = sliceBetween(
    holder,
    'Multi-caller unsupported-live removed-event owner/optional-visual payload',
    'void WebContentsHolder::ApplyTabGroupSidecarPreservedEmptyVisuals',
  )
  const preservedVisuals = sliceBetween(
    holder,
    'Multi-caller preserved-empty optional visual boundary for restored empty',
    'StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord(',
  )
  const stagedRemovedEventPayload = unsupportedLiveOwner
  const metadataOrderDefault = sliceBetween(
    holder,
    'std::optional<int32_t>\nWebContentsHolder::MetadataDerivedPreservedEmptyTabGroupOrderIndex',
    'bool WebContentsHolder::ApplyMetadataDerivedPreservedEmptyTabGroupOrderDefault',
  )
  const applyMetadataOrderDefault = sliceBetween(
    holder,
    'bool WebContentsHolder::ApplyMetadataDerivedPreservedEmptyTabGroupOrderDefault',
    'int32_t WebContentsHolder::ResolveRequestedPreservedEmptyTabGroupOrderIndex',
  )
  const requestedEmptyOrderDefault = sliceBetween(
    holder,
    'int32_t WebContentsHolder::ResolveRequestedPreservedEmptyTabGroupOrderIndex',
    'void WebContentsHolder::ApplyPreservedEmptyMetadataDefaultsToSidecar',
  )
  const preservedEmptyMetadataDefaults = sliceBetween(
    holder,
    'void WebContentsHolder::ApplyPreservedEmptyMetadataDefaultsToSidecar',
    'void WebContentsHolder::ApplyTabGroupSidecarSolMetadata',
  )
  const unsupportedDisplayRecord = sliceBetween(
    holder,
    'Multi-caller unsupported-live display fallback boundary for create',
    'Multi-caller preserved-empty optional order boundary for restore',
  )
  const preservedOrderIndex = sliceBetween(
    holder,
    'Multi-caller preserved-empty optional order boundary for restore',
    'bool WebContentsHolder::ApplySupportedLiveTabGroupVisualsFromExtensionDetails',
  )
  const unsupportedLiveDisplayProjectionSourceRead = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::UnsupportedLiveTabGroupDetailsOwnerProjection>\nWebContentsHolder::ResolveUnsupportedLiveTabGroupDetailsOwnerProjection',
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::BuildTabGroupDetails(int32_t group_id)',
  )
  const buildGroupDetails = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::BuildTabGroupDetails(int32_t group_id)',
    'base::Value::Dict WebContentsHolder::BuildTabGroupValue',
  )
  const preservedEmptyProjectionDetailsRead =
    preservedEmptyDetailsProjectionFromBuildGroupDetails(buildGroupDetails)
  const unsupportedOrderRefresh = sliceBetween(
    holder,
    'RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs(',
    'bool WebContentsHolder::PruneSupportedLiveTabGroupSidecarNonMetadataRecords',
  )
  const createTab = sliceBetween(
    holder,
    'int32_t WebContentsHolder::Create(',
    'WebContentsHolder::CreateDisplayMediaStreamUI(',
  )
  const restore = sliceBetween(
    holder,
    'WebContentsHolder::RestoreWindowSession(',
    'WebContentsHolder::ExtensionTabDetails BuildExtensionTabDetailsForHolder',
  )
  const ensureGroup = sliceBetween(
    holder,
    'void WebContentsHolder::EnsureTabGroup',
    'bool WebContentsHolder::HasTabGroup',
  )
  const ensureMissingOrderStage = sliceBetween(
    ensureGroup,
    'if (!entry.unsupported_live_display_order_index',
    '  ReserveNativeTabGroupId(group_id);',
  )
  const ensureHolderHintGate = sliceBetween(
    ensureGroup,
    'const bool can_stage_holder_hint_sidecar =',
    '  if (can_stage_holder_hint_sidecar)',
  )
  const createEmptyGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::CreateEmptyTabGroup',
    'bool WebContentsHolder::UngroupTabs',
  )
  const updateGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::UpdateTabGroup',
    'bool WebContentsHolder::MoveTabGroup',
  )
  const moveGroup = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroup(',
    'bool WebContentsHolder::DeleteTabGroup',
  )
  const adopt = sliceBetween(
    holder,
    'bool WebContentsHolder::AdoptIntoEmbedder',
    'bool WebContentsHolder::PromoteDetachedIntoEmbedder',
  )
  const groupTransfer = sliceBetween(
    holder,
    'bool WebContentsHolder::MoveTabGroupToEmbedder',
    'bool WebContentsHolder::GetBrowserTabState',
  )
  const emptyCapture = sliceBetween(
    holder,
    'void WebContentsHolder::StoreEmptyTabGroupSidecarFromLiveTabs',
    'RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs(',
  )
  const adoptModelTransfer = sliceBetween(
    adopt,
    'if (TryTransferHolderTabWithTabStripModel(',
    'if (model_transfer.attempted)',
  )
  const adoptFallback = sliceBetween(
    adopt,
    'holder->SetEmbedderWebContents(target_embedder);',
    'if (client.is_valid())',
  )
  const groupTransferSupported = sliceBetween(
    groupTransfer,
    'target_model->AddToGroupForRestore',
    'details = BuildTabGroupDetails(group_id);',
  )
  const groupTransferFallback = sliceBetween(
    groupTransfer,
    'auto& metadata = EnsureTabGroupSidecarEntry(group_id);',
    'details = BuildTabGroupDetails(group_id);',
  )

  assert.match(header, /ApplyTabGroupSidecarSolMetadata/)
  assert.match(
    header,
    /ApplyTabGroupSidecarSolMetadata\([\s\S]*std::optional<bool> explicit_preserve_when_empty\);/,
  )
  assert.match(header, /ApplyTabGroupSidecarPreservedEmptyOwner/)
  assert.match(header, /Multi-caller preserved-empty owner boundary/)
  assert.match(header, /restore,[\s\S]*empty capture,[\s\S]*explicit empty creation,[\s\S]*preserved-empty updates/)
  assert.match(
    header,
    /null[\s\S]*guard[\s\S]*writes only preserved_empty_window_id[\s\S]*preserved_empty_browser_context[\s\S]*Supported-model capture,[\s\S]*unsupported-live,[\s\S]*removed-event,[\s\S]*visual,[\s\S]*order,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes/,
  )
  assert.match(header, /ClearTabGroupSidecarPreservedEmptyRecord/)
  assert.match(header, /Preserved-empty record clear boundary/)
  assert.match(header, /metadata preserve toggles[\s\S]*supported-live cleanup fanout/)
  assert.match(header, /ClearTabGroupSidecarUnsupportedLiveDisplayRecord/)
  assert.match(header, /Unsupported-live display record clear boundary/)
  assert.match(header, /supported-live cleanup[\s\S]*explicit cleanup/)
  assert.match(header, /ClearTabGroupSidecarRemovedEventPayloadRecord/)
  assert.match(header, /Removed-event payload record clear boundary/)
  assert.match(header, /Clears only removed-event visual[\s\S]*owner fields/)
  assert.match(header, /ClearTabGroupSidecarNonMetadataRecordsForSupportedLiveModel/)
  assert.match(header, /Update and explicit clear paths share this null-guarded fanout/)
  assert.match(
    header,
    /record-specific clear helpers[\s\S]*Direct sidecar writes,[\s\S]*staging,[\s\S]*details,[\s\S]*supported-model writes stay outside/,
  )
  assert.match(header, /ClearSupportedLiveTabGroupSidecarNonMetadataRecords/)
  assert.match(header, /Group-id supported-live cleanup boundary for restore and prune callers/)
  assert.match(header, /owns[\s\S]*sidecar lookup[\s\S]*supported-model host guarding[\s\S]*delegating[\s\S]*only[\s\S]*entry-level record-specific cleanup fanout/i)
  assert.match(
    header,
    /Direct sidecar writes,[\s\S]*fallback staging,[\s\S]*preserved-empty staging,[\s\S]*metadata writes,[\s\S]*details,[\s\S]*supported-model writes stay outside/,
  )
  assert.match(header, /PruneSupportedLiveTabGroupSidecarNonMetadataRecords/)
  assert.match(header, /Boolean supported-live cleanup\/fallback decision boundary/)
  assert.match(header, /model-mutation[\s\S]*holder-fallback callers/)
  assert.match(header, /owns[\s\S]*supported[\s\S]*TabGroupModel host[\s\S]*existence signal/)
  assert.match(header, /delegates[\s\S]*true-branch cleanup[\s\S]*only[\s\S]*group-id[\s\S]*wrapper/)
  assert.match(header, /leaves[\s\S]*false-branch unsupported-live[\s\S]*display-order refresh[\s\S]*callers/)
  assert.match(
    header,
    /Direct sidecar writes,[\s\S]*staging,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside/,
  )
  assert.match(header, /Removed-event payload owner context is separate from unsupported-live/)
  assert.match(header, /live helper keeps enough owner context to[\s\S]*a later removed event/)
  assert.match(header, /Holder-hint owner seeding is direct in EnsureTabGroup\(\)/)
  assert.match(header, /CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder/)
  assert.match(header, /StageUnsupportedLiveTabGroupSidecarRemovedEventPayload/)
  assert.match(header, /Multi-caller unsupported-live removed-event owner\/optional-visual payload/)
  assert.match(header, /create,[\s\S]*update,[\s\S]*adoption,[\s\S]*group-transfer callers/)
  assert.match(header, /unsupported-live reachability gating/)
  assert.match(header, /owner-context writes before optional[\s\S]*visuals/)
  assert.match(header, /display-fallback-success gating for create\/update visual payload/)
  assert.match(header, /owner-only adoption\/group-transfer seeding/)
  assert.match(header, /empty-color[\s\S]*filtering/)
  assert.match(
    header,
    /Unsupported-live display,[\s\S]*preserved-empty,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside it/,
  )
  assert.doesNotMatch(header, /IsUnsupportedTabGroupSidecarHolderHintCandidate/)
  assert.doesNotMatch(header, /uses one holder-hint reachability gate/)
  assert.doesNotMatch(header, /StageUnsupportedTabGroupSidecarMissingDisplayOrderFromHolderHint/)
  assert.doesNotMatch(header, /StageUnsupportedTabGroupSidecarRemovedEventPayload/)
  assert.match(header, /ApplyTabGroupSidecarPreservedEmptyVisuals/)
  assert.match(header, /Multi-caller preserved-empty optional visual boundary/)
  assert.match(header, /restored empty[\s\S]*groups,[\s\S]*explicit empty creation,[\s\S]*preserved-empty update callers/)
  assert.match(header, /owns[\s\S]*null guard[\s\S]*optional[\s\S]*collapsed\/title writes,[\s\S]*non-empty color[\s\S]*writes,[\s\S]*empty-color filtering/)
  assert.match(
    header,
    /preserved-empty fields only\.[\s\S]*Supported-model[\s\S]*capture,[\s\S]*unsupported-live[\s\S]*removed-event payload,[\s\S]*owner,[\s\S]*order,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay/,
  )
  assert.doesNotMatch(header, /struct RemovedEventPayloadVisuals/)
  assert.match(header, /Multi-caller unsupported-live display fallback boundary for create/)
  assert.match(header, /restore,[\s\S]*order refresh,[\s\S]*update,[\s\S]*legacy move paths/)
  assert.match(header, /unsupported-live reachability gating/)
  assert.match(header, /Supported[\s\S]*cleanup,[\s\S]*preserved-empty,[\s\S]*removed-event,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside it/)
  assert.match(header, /Multi-caller unsupported-live removed-event owner\/optional-visual payload/)
  assert.match(header, /display-fallback-success gating for create\/update visual payload/)
  assert.match(header, /owner-only adoption\/group-transfer seeding/)
  assert.match(
    header,
    /Unsupported-live display,[\s\S]*preserved-empty,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside it/,
  )
  assert.doesNotMatch(header, /RemovedTabGroupDetailsProjection/)
  assert.doesNotMatch(header, /ResolveRemovedTabGroupDetailsProjectionFromSidecarSnapshot/)
  assert.doesNotMatch(header, /ApplyRemovedTabGroupDetailsProjectionToDetails/)
  assert.doesNotMatch(header, /BuildRemovedTabGroupDetailsFromProjection/)
  assert.doesNotMatch(header, /TabGroupSidecarHasRemovedEventRecord/)
  assert.doesNotMatch(header, /ClearTabGroupSidecarRemovedEventRecord/)
  assert.doesNotMatch(header, /FirstUnsupportedLiveTabGroupRemovalFallbackOwnerHolder/)
  assert.doesNotMatch(header, /ShouldSeedUnsupportedTabGroupRemovalFallbackOwner/)
  assert.doesNotMatch(header, /ShouldStoreUnsupportedLiveTabGroupRemovalFallbackOwner/)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupSidecarRemovalFallbackOwner/)
  assert.doesNotMatch(header, /ApplyUnsupportedTabGroupSidecarRemovalFallbackOwner/)
  assert.doesNotMatch(header, /ApplyTabGroupSidecarRemovedEventPayloadVisuals/)
  assert.doesNotMatch(header, /ApplyRemovedTabGroupSidecarDisplayPayloadVisuals/)
  assert.doesNotMatch(header, /ApplyRemovedTabGroupSidecarDisplayPayloadToDetails/)
  assert.doesNotMatch(header, /BuildRemovedTabGroupDetailsFromSidecar/)
  assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header)
  assert.doesNotMatch(header, /struct UnsupportedLiveTabGroupDisplayFallbackEntry/)
  assert.doesNotMatch(
    header,
    /static UnsupportedLiveTabGroupDisplayFallbackEntry\s+UnsupportedLiveTabGroupDisplayFallbackEntryFromSidecarSnapshot/,
  )
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupDisplayFallbackEntryFromSidecarSnapshot/)
  assertNoUnsupportedLiveDisplayFallbackPassThroughHelpers(header)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupSidecarDisplayFallbackToDetails/)
  assert.match(header, /TabGroupSidecarHasUnsupportedLiveDisplayRecord/)
  assert.match(
    header,
    /Compatibility for unsupported-live details read before a sidecar exists[\s\S]*require an explicit display[\s\S]*cannot masquerade as pre-sidecar/,
  )
  assert.doesNotMatch(header, /DefaultUnsupportedLiveTabGroupSidecarDisplayFallbackEntry/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromDefaultDisplayFallback/)
  assert.doesNotMatch(header, /BuildUnsupportedLiveTabGroupDetailsFromAvailableFallback/)
  assert.doesNotMatch(header, /BuildPreservedEmptyTabGroupDetailsFromAvailableSidecar/)
  assert.doesNotMatch(header, /PreservedEmptyTabGroupDetailsProjection/)
  assert.doesNotMatch(header, /ApplyPreservedEmptyTabGroupDetailsProjectionToDetails/)
  assert.doesNotMatch(header, /BuildPreservedEmptyTabGroupDetailsFromProjection/)
  assert.doesNotMatch(header, /ApplyPreservedEmptyTabGroupSidecarDisplayToDetails/)
  assert.match(header, /MetadataDerivedPreservedEmptyTabGroupOrderIndex/)
  assert.match(header, /ApplyMetadataDerivedPreservedEmptyTabGroupOrderDefault/)
  assert.match(header, /ApplyPreservedEmptyMetadataDefaultsToSidecar/)
  assert.doesNotMatch(header, /RefreshTabGroupSidecarEntryFromMetadata/)
  assert.match(header, /ResolveRequestedPreservedEmptyTabGroupOrderIndex/)
  assert.doesNotMatch(header, /struct UnsupportedLiveTabGroupDisplayFallbackRecordUpdate/)
  assert.match(header, /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord/)
  assert.doesNotMatch(header, /StageUnsupportedTabGroupSidecarDisplayFallbackRecord/)
  assert.doesNotMatch(header, /CanReachUnsupportedTabGroupFallbackFromHolderHint/)
  assert.doesNotMatch(holder, /CanReachUnsupportedTabGroupFallbackFromHolderHint/)
  assert.doesNotMatch(header, /FirstLiveHolderForLegacyOrStaleTabGroupFallback/)
  assert.doesNotMatch(holder, /FirstLiveHolderForLegacyOrStaleTabGroupFallback/)
  assert.doesNotMatch(header, /ResolveUnsupportedLiveTabGroupRemovedEventPayloadOwnerHolder/)
  assert.doesNotMatch(holder, /ResolveUnsupportedLiveTabGroupRemovedEventPayloadOwnerHolder/)
  assert.doesNotMatch(header, /FirstUnsupportedLiveTabGroupRemovedEventPayloadOwnerHolder/)
  assert.doesNotMatch(header, /ShouldSeedUnsupportedTabGroupRemovedEventPayloadOwner/)
  assert.doesNotMatch(header, /ShouldStoreUnsupportedLiveTabGroupRemovedEventPayloadOwner/)
  assert.doesNotMatch(header, /ShouldStoreUnsupportedLiveTabGroupDisplayFallback/)
  assert.doesNotMatch(holder, /ShouldStoreUnsupportedLiveTabGroupDisplayFallback/)
  assert.doesNotMatch(header, /ShouldSeedUnsupportedTabGroupDisplayFallbackOrderFromHolder/)
  assert.doesNotMatch(header, /ShouldSeedUnsupportedTabGroupSidecarDisplayFallbackOrder/)
  assert.match(header, /PreservedEmptyTabGroupSidecarOrderIndex/)
  assert.match(header, /ApplyPreservedEmptyTabGroupSidecarOrderIndex/)
  assert.match(header, /Multi-caller unsupported-live display fallback boundary for create/)
  assert.match(header, /restore,[\s\S]*order refresh,[\s\S]*update,[\s\S]*legacy move paths/)
  assert.match(
    header,
    /unsupported-live reachability gating,[\s\S]*explicit display-record marking,[\s\S]*empty-color filtering,[\s\S]*sparse visual\/order-only writes/,
  )
  assert.match(
    header,
    /Supported[\s\S]*cleanup,[\s\S]*preserved-empty,[\s\S]*removed-event,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside it; holder-hint missing-order staging[\s\S]*EnsureTabGroup/,
  )
  assert.match(header, /Multi-caller preserved-empty optional order boundary/)
  assert.match(header, /restore,[\s\S]*metadata[\s\S]*defaults,[\s\S]*empty capture,[\s\S]*explicit empty creation,[\s\S]*group moves/)
  assert.match(
    header,
    /null\/optional-index guarding[\s\S]*writes only preserved_empty_order_index[\s\S]*Unsupported-live,[\s\S]*removed-event,[\s\S]*visual,[\s\S]*owner,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model/,
  )
  assert.match(header, /RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs/)
  assert.match(header, /PruneSupportedLiveTabGroupSidecarNonMetadataRecords/)
  assert.doesNotMatch(header, /RefreshMixedBoundaryTabGroupSidecarRecordsFromLiveTabs/)
  assert.doesNotMatch(header, /RefreshTabGroupSidecarRecordsFromLiveTabs/)
  assert.doesNotMatch(header, /ApplyTabGroupSidecarOrderIndex/)
  assert.doesNotMatch(header, /(^|[^\w])TabGroupSidecarOrderIndex\(/)
  assert.doesNotMatch(header, /ApplyTabGroupSidecarOwner\(/)
  assert.doesNotMatch(header, /ApplyTabGroupSidecarFallbackVisuals/)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupSidecarFallbackOwner/)
  assert.doesNotMatch(header, /ApplyUnsupportedTabGroupSidecarFallbackOwner/)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupSidecarFallbackVisuals/)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupSidecarDisplayFallbackVisuals/)
  assert.doesNotMatch(header, /ApplyUnsupportedLiveTabGroupSidecarDisplayFallbackOrder/)
  assert.doesNotMatch(header, /ApplyUnsupportedTabGroupSidecarDisplayFallbackOrder/)
  assert.doesNotMatch(header, /StoreUnsupportedTabGroupOrderSidecarFallbackFromLiveTabs/)
  assert.doesNotMatch(header, /ShouldSeedUnsupportedTabGroupSidecarFallback/)
  assert.doesNotMatch(header, /ShouldStoreUnsupportedTabGroupSidecarFallback/)
  assert.doesNotMatch(header, /ClearTabGroupSidecarLiveVisualOrder/)
  assert.doesNotMatch(header, /ClearSupportedLiveTabGroupSidecarVisualOrder/)
  assert.doesNotMatch(header, /StoreUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs/)
  assert.doesNotMatch(header, /SyncTabGroupSidecarVisualOrderFromLiveTabs/)
  assert.doesNotMatch(header, /ResolveStaleUnsupportedLiveTabGroupSidecarDisplayFallbackOrderIndex/)
  assert.doesNotMatch(holder, /ResolveStaleUnsupportedLiveTabGroupSidecarDisplayFallbackOrderIndex/)

  assert.match(solMetadata, /entry->metadata_json = std::move\(\*metadata_json\)/)
  assert.match(solMetadata, /entry->explicit_preserve_when_empty = \*explicit_preserve_when_empty/)
  assert.match(solMetadata, /ApplyPreservedEmptyMetadataDefaultsToSidecar\(entry\)/)
  assert.doesNotMatch(solMetadata, /entry->preserve_when_empty|MetadataRequestsPreserveWhenEmpty/)
  assert.match(solMetadata, /if \(!TabGroupSidecarPreservesWhenEmpty\(\*entry\)\)\s*ClearTabGroupSidecarPreservedEmptyRecord\(entry\)/)
  assert.doesNotMatch(solMetadata, /ClearTabGroupSidecarUnsupportedLiveDisplayRecord|ClearTabGroupSidecarRemovedEventPayloadRecord/)
  assert.doesNotMatch(holder, /\/\*preserve_when_empty=\*\//)
  assert.match(restore, /\/\*explicit_preserve_when_empty=\*\/std::make_optional\(true\)/)
  assert.match(createEmptyGroup, /\/\*explicit_preserve_when_empty=\*\/std::make_optional\(true\)/)
  assert.match(preservedOwner, /Multi-caller preserved-empty owner boundary/)
  assert.match(preservedOwner, /restore,[\s\S]*empty capture,[\s\S]*explicit empty creation,[\s\S]*preserved-empty updates/)
  assert.match(preservedOwner, /owns null guarding/)
  assert.match(
    preservedOwner,
    /writes only preserved_empty_window_id[\s\S]*preserved_empty_browser_context/,
  )
  assert.match(
    preservedOwner,
    /Supported-model capture,[\s\S]*unsupported-live,[\s\S]*removed-event,[\s\S]*visual,[\s\S]*order,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes[\s\S]*stay outside/,
  )
  assert.match(preservedOwner, /if \(!entry\)\s*return/)
  assert.match(preservedOwner, /entry->preserved_empty_window_id = window_id/)
  assert.match(preservedOwner, /entry->preserved_empty_browser_context = browser_context/)
  assert.equal(
    countMatches(holder, /ApplyTabGroupSidecarPreservedEmptyOwner\(/g),
    5,
    'preserved-empty owner should keep one helper definition plus restore, empty-capture, create-empty, and update callers',
  )
  assert.doesNotMatch(preservedOwner, /ShouldStoreUnsupportedLiveTabGroupRemovedEventPayloadOwner/)
  assert.doesNotMatch(preservedOwner, /ShouldSeedUnsupportedTabGroupRemovedEventPayloadOwner/)
  assert.doesNotMatch(
    preservedOwner,
    /supported_model|unsupported_live_|removed_event_|preserved_empty_collapsed|preserved_empty_color|preserved_empty_title|preserved_empty_order_index|metadata_json|entry->explicit_preserve_when_empty|ApplyTabGroupSidecarSolMetadata|StageUnsupported|ApplyTabGroupSidecarPreservedEmptyVisuals|ApplyPreservedEmptyTabGroupSidecarOrderIndex|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ChangeTabGroupVisuals/,
  )
  assert.doesNotMatch(header, /IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate/)
  assert.doesNotMatch(holder, /IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate/)
  assert.match(unsupportedSidecarStageGate, /if \(group_id < 0\)\s*return false/)
  assert.match(unsupportedSidecarStageGate, /bool has_unsupported_live_holder = false/)
  assert.match(unsupportedSidecarStageGate, /!HolderIsLive\(holder\.get\(\)\) \|\|\s*holder->group_id\(\) != group_id/)
  assert.match(unsupportedSidecarStageGate, /!holder->surface_hosted\(\) &&\s*GetSupportedTabStripModelForEmbedder\(holder->embedder_web_contents\(\)\)/)
  assert.match(unsupportedSidecarStageGate, /return false/)
  assert.match(unsupportedSidecarStageGate, /if \(holder->web_contents\(\)\)\s*has_unsupported_live_holder = true/)
  assert.match(unsupportedSidecarStageGate, /has_unsupported_live_holder = true/)
  assert.match(unsupportedSidecarStageGate, /return has_unsupported_live_holder/)
  assert.doesNotMatch(
    unsupportedSidecarStageGate,
    /TabGroupHasSupportedModelHost|IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate|UnsupportedLiveTabGroupDisplayProjectionSource|entry->|entry\.|removed_event_|unsupported_live_display_/,
  )
  assert.equal(
    countMatches(holder, /CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder\(/g),
    3,
    'unsupported-live sidecar reachability gate should stay shared by one definition plus removed-event and display staging callers',
  )
  assert.match(
    unsupportedLiveOwner,
    /CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder\(group_id\)/,
  )
  assert.doesNotMatch(unsupportedLiveOwner, /ShouldStoreUnsupportedLiveTabGroupRemovedEventPayloadOwner/)
  assert.doesNotMatch(unsupportedLiveOwner, /ResolveUnsupportedLiveTabGroupRemovedEventPayloadOwnerHolder/)
  assert.doesNotMatch(unsupportedLiveOwner, /HolderIsLive\(holder\.get\(\)\)|TabGroupHasSupportedModelHost/)
  assert.ok(
    unsupportedLiveOwner.indexOf('CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder') <
      unsupportedLiveOwner.indexOf('entry->removed_event_window_id = window_id'),
    'unsupported live removed-event payload writes should resolve owner reachability before writes',
  )
  assert.match(unsupportedLiveOwner, /entry->removed_event_window_id = window_id/)
  assert.match(unsupportedLiveOwner, /entry->removed_event_browser_context = browser_context/)
  assert.ok(
    unsupportedLiveOwner.indexOf('entry->removed_event_browser_context = browser_context') <
      unsupportedLiveOwner.indexOf('if (stage_visuals)'),
    'removed-event payload helper should write owner context before optional visuals',
  )
  assert.match(unsupportedLiveOwner, /if \(stage_visuals\)/)
  assert.match(unsupportedLiveOwner, /if \(collapsed\)\s*entry->removed_event_collapsed = \*collapsed/)
  assert.match(unsupportedLiveOwner, /if \(color && !color->empty\(\)\)\s*entry->removed_event_color = \*color/)
  assert.match(unsupportedLiveOwner, /if \(title\)\s*entry->removed_event_title = \*title/)
  assert.doesNotMatch(
    unsupportedLiveOwner,
    /unsupported_live_display_|preserved_empty_|ApplyTabGroupSidecarPreservedEmpty|StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord/,
  )
  assert.match(ensureHolderHintGate, /holder_hint && holder_hint->web_contents\(\)/)
  assert.match(ensureHolderHintGate, /holder_hint->embedder_web_contents\(\)/)
  assert.match(
    ensureHolderHintGate,
    /!GetSupportedTabStripModelForEmbedder\(\s*holder_hint->embedder_web_contents\(\)\)/,
  )
  assert.doesNotMatch(
    ensureHolderHintGate,
    /entry\.|entry->|removed_event_|unsupported_live_display_|StageUnsupported|CanReachUnsupportedTabGroupFallbackFromHolderHint|extension_window_id|GetBrowserContext|IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate|ComputeTabOrderForEmbedder|TabOrderIndexForWebContentsId/,
  )
  assert.doesNotMatch(holder, /IsUnsupportedTabGroupSidecarHolderHintCandidate/)
  assert.equal(
    countMatches(ensureGroup, /GetSupportedTabStripModelForEmbedder\(/g),
    1,
    'EnsureTabGroup should keep the supported-model check in the single holder-hint gate',
  )
  assert.doesNotMatch(ensureGroup, /CanReachUnsupportedTabGroupFallbackFromHolderHint/)
  assert.doesNotMatch(ensureGroup, /ShouldSeedUnsupportedTabGroupRemovedEventPayloadOwner/)
  assert.doesNotMatch(ensureGroup, /StageUnsupportedTabGroupSidecarRemovedEventPayload/)
  assert.match(ensureGroup, /if \(can_stage_holder_hint_sidecar\)/)
  assert.ok(
    ensureGroup.indexOf('can_stage_holder_hint_sidecar') <
      ensureGroup.indexOf('entry.removed_event_window_id = holder_hint->extension_window_id()') &&
      ensureGroup.indexOf('entry.removed_event_window_id = holder_hint->extension_window_id()') <
        ensureGroup.indexOf('ComputeTabOrderForEmbedder'),
    'holder-hint removed-event payload writes should resolve holder-hint reachability before owner writes',
  )
  assert.doesNotMatch(
    ensureGroup,
    /!holder_hint->web_contents|!holder_hint->embedder_web_contents|IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate/,
  )
  assert.match(ensureGroup, /entry\.removed_event_window_id = holder_hint->extension_window_id\(\)/)
  assert.match(
    ensureGroup,
    /entry\.removed_event_browser_context =\s*holder_hint->web_contents\(\)->GetBrowserContext\(\)/,
  )
  assert.match(preservedVisuals, /if \(!entry\)\s*return/)
  assert.match(preservedVisuals, /Multi-caller preserved-empty optional visual boundary/)
  assert.match(preservedVisuals, /restored empty[\s\S]*groups,[\s\S]*explicit empty creation,[\s\S]*preserved-empty update callers/)
  assert.match(preservedVisuals, /owns[\s\S]*the null guard/)
  assert.match(preservedVisuals, /optional[\s\S]*collapsed\/title writes/)
  assert.match(preservedVisuals, /non-empty color writes/)
  assert.match(preservedVisuals, /empty-color filtering/)
  assert.match(
    preservedVisuals,
    /Supported-model[\s\S]*capture,[\s\S]*unsupported-live[\s\S]*display,[\s\S]*removed-event payload,[\s\S]*owner,[\s\S]*order,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay/,
  )
  assert.ok(
    preservedVisuals.indexOf('if (!entry)') <
      preservedVisuals.indexOf('entry->preserved_empty_collapsed = *collapsed'),
    'preserved-empty visual helper should null-guard before sparse visual writes',
  )
  assert.match(preservedVisuals, /if \(collapsed\)\s*entry->preserved_empty_collapsed = \*collapsed/)
  assert.match(preservedVisuals, /if \(color && !color->empty\(\)\)/)
  assert.match(preservedVisuals, /entry->preserved_empty_color = \*color/)
  assert.match(preservedVisuals, /if \(title\)\s*entry->preserved_empty_title = \*title/)
  assert.equal(
    countMatches(holder, /ApplyTabGroupSidecarPreservedEmptyVisuals\(/g),
    4,
    'preserved-empty extension visuals should keep one helper definition plus restore, create-empty, and update callers',
  )
  assert.doesNotMatch(
    preservedVisuals,
    /unsupported_live_display_|removed_event_|metadata_json|ApplyTabGroupSidecarSolMetadata|entry->collapsed|entry->color|entry->title|TabGroupVisualData|CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder|StageUnsupportedLiveTabGroupSidecarRemovedEventPayload|ApplyPreservedEmptyTabGroupSidecarOrderIndex|ApplyTabGroupSidecarPreservedEmptyOwner|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ChangeTabGroupVisuals/,
  )
  assert.match(stagedRemovedEventPayload, /bool stage_visuals/)
  assert.match(stagedRemovedEventPayload, /std::optional<bool> collapsed/)
  assert.match(stagedRemovedEventPayload, /const std::optional<std::string>& color/)
  assert.match(stagedRemovedEventPayload, /const std::optional<std::string>& title/)
  assert.match(stagedRemovedEventPayload, /if \(stage_visuals\)/)
  assert.match(stagedRemovedEventPayload, /Multi-caller unsupported-live removed-event owner\/optional-visual payload/)
  assert.match(stagedRemovedEventPayload, /create,[\s\S]*update,[\s\S]*adoption,[\s\S]*group-transfer callers/)
  assert.match(stagedRemovedEventPayload, /display-fallback-success gating for create\/update visual payload/)
  assert.match(stagedRemovedEventPayload, /owner-only adoption\/group-transfer seeding/)
  assert.match(stagedRemovedEventPayload, /entry->removed_event_collapsed = \*collapsed/)
  assert.match(stagedRemovedEventPayload, /entry->removed_event_color = \*color/)
  assert.match(stagedRemovedEventPayload, /entry->removed_event_title = \*title/)
  assert.match(
    stagedRemovedEventPayload,
    /Unsupported-live display,[\s\S]*preserved-empty,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside it/,
  )
  assert.doesNotMatch(stagedRemovedEventPayload, /RemovedEventPayloadVisuals|visuals->|preserved_empty_|unsupported_live_display_|metadata_json|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|entry->collapsed|entry->color|entry->title/)
  assert.match(metadataOrderDefault, /MetadataEmptyGroupOrderIndex\(entry\.metadata_json\)/)
  assert.match(applyMetadataOrderDefault, /if \(!entry \|\| entry->preserved_empty_order_index\)/)
  assert.match(
    applyMetadataOrderDefault,
    /MetadataDerivedPreservedEmptyTabGroupOrderIndex\(\*entry\)/,
  )
  assert.match(applyMetadataOrderDefault, /ApplyPreservedEmptyTabGroupSidecarOrderIndex\(entry, order_index\)/)
  assert.match(requestedEmptyOrderDefault, /if \(requested_order_index\)[\s\S]*return \*requested_order_index/)
  assert.match(
    requestedEmptyOrderDefault,
    /if \(preserved_empty_order_index\)[\s\S]*return \*preserved_empty_order_index/,
  )
  assert.match(requestedEmptyOrderDefault, /return fallback_order_index/)
  assert.match(
    preservedEmptyMetadataDefaults,
    /if \(!TabGroupSidecarPreservesWhenEmpty\(\*entry\)\)\s*return/,
  )
  assert.match(
    preservedEmptyMetadataDefaults,
    /ApplyMetadataDerivedPreservedEmptyTabGroupOrderDefault\(entry\)/,
  )
  assert.doesNotMatch(
    preservedEmptyMetadataDefaults,
    /entry->explicit_preserve_when_empty|entry->preserve_when_empty|MetadataEmptyGroupOrderIndex/,
  )
  assert.doesNotMatch(unsupportedDisplayRecord, /UnsupportedLiveTabGroupDisplayFallbackRecordUpdate/)
  assert.match(unsupportedDisplayRecord, /std::optional<bool> collapsed/)
  assert.match(unsupportedDisplayRecord, /const std::optional<std::string>& color/)
  assert.match(unsupportedDisplayRecord, /const std::optional<std::string>& title/)
  assert.match(unsupportedDisplayRecord, /std::optional<int32_t> order_index/)
  assert.match(
    unsupportedDisplayRecord,
    /CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder\(group_id\)/,
  )
  assert.match(unsupportedDisplayRecord, /Multi-caller unsupported-live display fallback boundary for create/)
  assert.match(unsupportedDisplayRecord, /restore,[\s\S]*order refresh,[\s\S]*update,[\s\S]*legacy move paths/)
  assert.match(unsupportedDisplayRecord, /reachability gating/)
  assert.match(unsupportedDisplayRecord, /explicit display-record marking/)
  assert.match(unsupportedDisplayRecord, /empty-color filtering/)
  assert.match(unsupportedDisplayRecord, /sparse visual\/order-only writes/)
  assert.match(
    unsupportedDisplayRecord,
    /Supported cleanup,[\s\S]*preserved-empty,[\s\S]*removed-event,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model writes stay outside it/,
  )
  assert.match(unsupportedDisplayRecord, /holder-hint missing-order staging remains direct in EnsureTabGroup/)
  assert.doesNotMatch(unsupportedDisplayRecord, /HolderIsLive\(holder\.get\(\)\)|TabGroupHasSupportedModelHost/)
  assert.equal(
    countMatches(holder, /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(/g),
    6,
    'unsupported-live display fallback should keep one helper definition plus create, restore, refresh, update, and legacy move callers',
  )
  assert.equal(
    countMatches(holder, /entry(?:->|\.)unsupported_live_display_record = true/g),
    2,
    'unsupported-live display record marking should stay centralized in the live helper and EnsureTabGroup holder-hint block',
  )
  assert.equal(
    countMatches(holder, /entry(?:->|\.)unsupported_live_display_order_index = order_index/g),
    2,
    'unsupported-live order-index writes should stay centralized in the live helper and EnsureTabGroup holder-hint block',
  )
  assert.match(unsupportedDisplayRecord, /entry->unsupported_live_display_record = true/)
  assert.ok(
      unsupportedDisplayRecord.indexOf('CanStageUnsupportedLiveTabGroupSidecarRecordFromLiveHolder') <
      unsupportedDisplayRecord.indexOf('entry->unsupported_live_display_record = true') &&
      unsupportedDisplayRecord.indexOf('entry->unsupported_live_display_record = true') <
        unsupportedDisplayRecord.indexOf('entry->unsupported_live_display_collapsed = *collapsed'),
    'unsupported display fallback record writes should resolve display fallback reachability before writes',
  )
  assert.match(unsupportedDisplayRecord, /entry->unsupported_live_display_collapsed = \*collapsed/)
  assert.match(unsupportedDisplayRecord, /entry->unsupported_live_display_color = \*color/)
  assert.match(unsupportedDisplayRecord, /entry->unsupported_live_display_title = \*title/)
  assert.match(unsupportedDisplayRecord, /entry->unsupported_live_display_order_index = order_index/)
  assert.doesNotMatch(unsupportedDisplayRecord, /ApplyTabGroupSidecarRemovedEventPayloadVisuals/)
  assert.doesNotMatch(unsupportedDisplayRecord, /update\.|preserved_empty_|removed_event_|metadata_json|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ClearSupportedLiveTabGroupSidecarNonMetadataRecords|entry->collapsed|entry->color|entry->title/)
  assert.match(preservedOrderIndex, /entry->preserved_empty_order_index = order_index/)
  assert.match(preservedOrderIndex, /if \(!entry \|\| !order_index\)\s*return/)
  assert.match(preservedOrderIndex, /Multi-caller preserved-empty optional order boundary/)
  assert.match(preservedOrderIndex, /owns[\s\S]*null\/optional-index guarding/)
  assert.match(
    preservedOrderIndex,
    /writes only preserved_empty_order_index[\s\S]*Unsupported-live,[\s\S]*removed-event,[\s\S]*visual,[\s\S]*owner,[\s\S]*metadata,[\s\S]*details,[\s\S]*supported-model[\s\S]*writes stay/,
  )
  assert.doesNotMatch(preservedOrderIndex, /unsupported_live_display_order_index/)
  assert.equal(
    countMatches(holder, /ApplyPreservedEmptyTabGroupSidecarOrderIndex\(/g),
    6,
    'preserved-empty order should keep one helper definition plus restore, metadata-default, empty-capture, create-empty, and move callers',
  )
  assert.doesNotMatch(
    preservedOrderIndex,
    /unsupported_live_display_|removed_event_|preserved_empty_collapsed|preserved_empty_color|preserved_empty_title|preserved_empty_window_id|preserved_empty_browser_context|metadata_json|ApplyTabGroupSidecarSolMetadata|entry->collapsed|entry->color|entry->title|StageUnsupported|ApplyTabGroupSidecarPreservedEmptyVisuals|ApplyTabGroupSidecarPreservedEmptyOwner|Build[A-Za-z]*TabGroupDetails|GetSupportedTabStripModelForEmbedder|ChangeTabGroupVisuals/,
  )
  assert.doesNotMatch(holder, /StageUnsupportedTabGroupSidecarMissingDisplayOrderFromHolderHint/)
  assert.match(ensureMissingOrderStage, /!entry\.unsupported_live_display_order_index &&\s*can_stage_holder_hint_sidecar/)
  assert.match(ensureMissingOrderStage, /ComputeTabOrderForEmbedder\(holder_hint->embedder_web_contents\(\)\)/)
  assert.match(ensureMissingOrderStage, /TabOrderIndexForWebContentsId\(live_order, holder_hint->wc_id\(\)\)/)
  assert.match(ensureMissingOrderStage, /if \(order_index\)/)
  assert.match(ensureMissingOrderStage, /entry\.unsupported_live_display_record = true/)
  assert.match(ensureMissingOrderStage, /entry\.unsupported_live_display_order_index = order_index/)
  assert.ok(
    ensureGroup.indexOf('can_stage_holder_hint_sidecar') <
      ensureGroup.indexOf('entry.removed_event_window_id = holder_hint->extension_window_id()') &&
      ensureGroup.indexOf('entry.removed_event_browser_context') <
        ensureGroup.indexOf('ComputeTabOrderForEmbedder') &&
      ensureGroup.indexOf('ComputeTabOrderForEmbedder') <
        ensureGroup.indexOf('TabOrderIndexForWebContentsId') &&
      ensureGroup.indexOf('TabOrderIndexForWebContentsId') <
        ensureGroup.indexOf('entry.unsupported_live_display_record = true') &&
      ensureGroup.indexOf('entry.unsupported_live_display_record = true') <
        ensureGroup.indexOf('entry.unsupported_live_display_order_index = order_index'),
    'EnsureTabGroup should seed removed-event owner, compute order, project an index, then write the display record',
  )
  assert.doesNotMatch(
    ensureMissingOrderStage,
    /StageUnsupportedTabGroupSidecarDisplayFallbackRecord|StageUnsupportedTabGroupSidecarRemovedEventPayload|Build[A-Za-z]*TabGroupDetails|removed_event_|GetSupportedTabStripModelForEmbedder|holder_hint && holder_hint->web_contents|unsupported_live_display_collapsed|unsupported_live_display_color|unsupported_live_display_title|std::find|std::distance|UnsupportedLiveTabGroupDisplayFallbackRecordUpdate|update\.|ApplyPreservedEmptyTabGroupSidecarOrderIndex/,
  )
  assertPreservedEmptyDetailsProjection(preservedEmptyProjectionDetailsRead)
  assert.doesNotMatch(holder, /ResolveRemovedTabGroupDetailsProjectionFromSidecarSnapshot/)
  assert.doesNotMatch(holder, /RemovedTabGroupDetailsProjection/)
  assertUnsupportedLiveOwnerProjectionResolver(unsupportedLiveDisplayProjectionSourceRead)
  assert.doesNotMatch(header, /UnsupportedLiveTabGroupResolvedContext/)
  assert.match(header, /ResolveUnsupportedLiveTabGroupDetailsOwnerProjection/)
  assertNoGenericTabGroupDetailsAvailableSource(header)
  assert.doesNotMatch(header, /IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate/)
  assert.doesNotMatch(holder, /IsUnsupportedLiveTabGroupSidecarLiveHolderCandidate/)
  assertUnsupportedLiveOwnerProjectionResolver(unsupportedLiveDisplayProjectionSourceRead)
  assertInlineTabGroupDetailsSourceOrder(buildGroupDetails)
  assert.match(
    unsupportedOrderRefresh,
    /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(\s*group_id,\s*entry,\s*std::nullopt,\s*std::nullopt,\s*std::nullopt,\s*index\)/,
  )
  assert.ok(
    ensureGroup.indexOf('entry.removed_event_browser_context') <
      ensureGroup.indexOf('ComputeTabOrderForEmbedder'),
    'EnsureTabGroup should stage removed-event owner before missing-order materialization',
  )
  assert.doesNotMatch(ensureGroup, /CanReachUnsupportedTabGroupFallbackFromHolderHint/)
  assert.doesNotMatch(ensureGroup, /ShouldSeedUnsupportedTabGroupSidecarDisplayFallbackOrder/)
  assert.doesNotMatch(
    ensureMissingOrderStage,
    /GetSupportedTabStripModelForEmbedder\(\s*holder_hint->embedder_web_contents\(\)\)|holder_hint && holder_hint->web_contents\(\)|StageUnsupportedTabGroupSidecarDisplayFallbackRecord\(/,
  )
  assert.doesNotMatch(ensureGroup, /!entry\.order_index/)

  const sidecarCallers = [
    createTab,
    restore,
    createEmptyGroup,
    updateGroup,
    moveGroup,
    adopt,
    groupTransfer,
  ].join('\n')
  assert.doesNotMatch(
    sidecarCallers,
    /\b(?:metadata|updated_metadata|entry)\.(?:metadata_json|explicit_preserve_when_empty|preserve_when_empty|fallback_window_id|fallback_browser_context|window_id|browser_context|order_index|preserved_empty_order_index|unsupported_live_display_order_index|unsupported_live_display_record|collapsed|color|title|preserved_empty_window_id|preserved_empty_browser_context|removed_event_window_id|removed_event_browser_context|preserved_empty_collapsed|preserved_empty_color|preserved_empty_title|unsupported_live_display_collapsed|unsupported_live_display_color|unsupported_live_display_title|removed_event_collapsed|removed_event_color|removed_event_title)\s*=/,
  )
  assert.doesNotMatch(
    sidecarCallers,
    /\b(?:metadata_it|it)->second\.(?:metadata_json|explicit_preserve_when_empty|preserve_when_empty|fallback_window_id|fallback_browser_context|window_id|browser_context|order_index|preserved_empty_order_index|unsupported_live_display_order_index|unsupported_live_display_record|collapsed|color|title|preserved_empty_window_id|preserved_empty_browser_context|removed_event_window_id|removed_event_browser_context|preserved_empty_collapsed|preserved_empty_color|preserved_empty_title|unsupported_live_display_collapsed|unsupported_live_display_color|unsupported_live_display_title|removed_event_collapsed|removed_event_color|removed_event_title)\s*=/,
  )
  assert.doesNotMatch(sidecarCallers, /ApplyTabGroupSidecarFallbackVisuals/)
  assert.doesNotMatch(sidecarCallers, /ApplyTabGroupSidecarOwner\(/)
  assert.doesNotMatch(sidecarCallers, /ApplyUnsupportedLiveTabGroupSidecarFallbackVisuals/)
  assert.doesNotMatch(sidecarCallers, /StoreUnsupportedTabGroupOrderSidecarFallbackFromLiveTabs/)

  assert.match(createTab, /ApplySupportedLiveTabGroupVisualsFromExtensionDetails\(\s*final_group_id/)
  assert.match(
    createTab,
    /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(\s*final_group_id,\s*&metadata,\s*group_collapsed_override,\s*group_color,\s*group_title,\s*std::nullopt\)/,
  )
  assert.doesNotMatch(createTab, /RemovedEventPayloadVisuals|removed_event_payload_visuals/)
  assert.ok(
    createTab.indexOf('StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord(') <
      createTab.indexOf('StageUnsupportedLiveTabGroupSidecarRemovedEventPayload('),
    'Create should stage unsupported-live display fallback before the removed-event payload',
  )
  assert.match(
    createTab,
    /StageUnsupportedLiveTabGroupSidecarRemovedEventPayload\(\s*final_group_id,\s*&metadata,[\s\S]*wrote_unsupported_live_display_fallback,\s*group_collapsed_override,\s*group_color,\s*group_title\)/,
  )
  assert.doesNotMatch(createTab, /ApplyTabGroupSidecarRemovedEventPayloadVisuals/)
  assert.doesNotMatch(createTab, /ApplyTabGroupSidecarPreservedEmptyOwner\(\s*&metadata/)
  assert.match(restore, /ApplyTabGroupSidecarPreservedEmptyVisuals\(\s*&metadata/)
  assert.match(restore, /ApplyTabGroupSidecarSolMetadata\(\s*&metadata/)
  assert.match(restore, /ApplyTabGroupSidecarPreservedEmptyOwner\(\s*&metadata/)
  assert.match(restore, /ApplyPreservedEmptyTabGroupSidecarOrderIndex\(\s*&metadata/)
  assert.match(restore, /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(\s*group_id,\s*metadata,\s*std::nullopt,\s*std::nullopt,\s*std::nullopt/)
  assert.match(emptyCapture, /ApplyTabGroupSidecarPreservedEmptyOwner\(\s*entry/)
  assert.doesNotMatch(ensureGroup, /StageUnsupportedTabGroupSidecarRemovedEventPayload/)
  assert.match(ensureGroup, /if \(can_stage_holder_hint_sidecar\)/)
  assert.match(ensureGroup, /entry\.removed_event_window_id = holder_hint->extension_window_id\(\)/)
  assert.match(
    ensureGroup,
    /entry\.removed_event_browser_context =\s*holder_hint->web_contents\(\)->GetBrowserContext\(\)/,
  )
  assert.match(createEmptyGroup, /ApplyTabGroupSidecarPreservedEmptyVisuals\(&metadata/)
  assert.match(createEmptyGroup, /ApplyTabGroupSidecarSolMetadata\(\s*&metadata/)
  assert.match(createEmptyGroup, /ResolveRequestedPreservedEmptyTabGroupOrderIndex\(\s*order_index,\s*metadata\.preserved_empty_order_index/)
  assert.doesNotMatch(createEmptyGroup, /metadata\.order_index\.value_or/)
  assert.doesNotMatch(holder, /metadata\.order_index\.value_or/)
  assert.match(createEmptyGroup, /ApplyTabGroupSidecarPreservedEmptyOwner\(\s*&metadata/)
  assert.match(updateGroup, /ApplySupportedLiveTabGroupVisualsFromExtensionDetails\(\s*group_id, live_embedder/)
  assert.match(
    updateGroup,
    /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(\s*group_id,\s*&updated_metadata,\s*collapsed,\s*color,\s*title,\s*FirstTabOrderIndexForGroup\(group_id\)\)/,
  )
  assert.doesNotMatch(updateGroup, /RemovedEventPayloadVisuals|removed_event_payload_visuals/)
  assert.ok(
    updateGroup.indexOf('StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord(') <
        updateGroup.indexOf('StageUnsupportedLiveTabGroupSidecarRemovedEventPayload('),
    'Update should resolve display order and stage unsupported-live display fallback before the removed-event payload',
  )
  assert.match(
    updateGroup,
    /StageUnsupportedLiveTabGroupSidecarRemovedEventPayload\(\s*group_id,\s*&updated_metadata,[\s\S]*wrote_unsupported_live_display_fallback,\s*collapsed,\s*color,\s*title\)/,
  )
  assert.doesNotMatch(updateGroup, /ApplyTabGroupSidecarRemovedEventPayloadVisuals/)
  assert.match(updateGroup, /ApplyTabGroupSidecarPreservedEmptyVisuals\(&updated_metadata/)
  assert.match(updateGroup, /ApplyTabGroupSidecarPreservedEmptyOwner\(\s*&updated_metadata/)
  assert.match(
    updateGroup,
    /ApplyTabGroupSidecarSolMetadata\(\s*&updated_metadata,\s*metadata_json,\s*\/\*explicit_preserve_when_empty=\*\/std::nullopt/,
  )
  assert.doesNotMatch(
    sliceBetween(
      updateGroup,
      'if (has_supported_model_host) {',
      '} else if (live_embedder) {',
    ),
    /StageUnsupportedLiveTabGroupSidecarRemovedEventPayload|ApplyTabGroupSidecarPreservedEmptyOwner/,
  )
  assert.match(moveGroup, /ApplyPreservedEmptyTabGroupSidecarOrderIndex\(\s*FindTabGroupSidecarEntry\(group_id\),\s*clamped_index\)/)
  assert.match(moveGroup, /StageUnsupportedLiveTabGroupSidecarDisplayFallbackRecord\(\s*group_id,\s*FindTabGroupSidecarEntry\(group_id\),\s*std::nullopt,\s*std::nullopt,\s*std::nullopt,\s*clamped_index\)/)
  assert.doesNotMatch(
    adoptModelTransfer,
    /StageUnsupportedLiveTabGroupSidecarRemovedEventPayload|ApplyTabGroupSidecarPreservedEmptyOwner/,
  )
  assert.match(adoptFallback, /StageUnsupportedLiveTabGroupSidecarRemovedEventPayload\(\s*holder->group_id\(\),\s*metadata/)
  assert.match(adoptFallback, /\/\*stage_visuals=\*\/false,\s*std::nullopt,\s*std::nullopt,\s*std::nullopt/)
  assert.doesNotMatch(
    groupTransferSupported,
    /StageUnsupportedLiveTabGroupSidecarRemovedEventPayload|ApplyTabGroupSidecarPreservedEmptyOwner/,
  )
  assert.match(groupTransferFallback, /StageUnsupportedLiveTabGroupSidecarRemovedEventPayload\(\s*group_id,\s*&metadata,\s*target_window_id/)
  assert.match(groupTransferFallback, /\/\*stage_visuals=\*\/false,\s*std::nullopt,\s*std::nullopt,\s*std::nullopt/)
})

test('authoritative Chromium windows reject empty live-group sidecars and deleted native ids', () => {
  const holder = readWorkspaceFile(
    'electron-dev/src/electron/shell/browser/api/electron_api_web_contents_holder.cc',
  )
  const buildDetails = sliceBetween(
    holder,
    'std::optional<WebContentsHolder::ExtensionTabGroupDetails>\nWebContentsHolder::BuildTabGroupDetails(int32_t group_id)',
    '// static\nbase::Value::Dict WebContentsHolder::BuildTabGroupValue',
  )
  const preservedDetails = sliceBetween(
    buildDetails,
    'if (sidecar_snapshot) {\n    if (!TabGroupSidecarHasPreservedEmptyRecord',
    '\n  }\n\n  return std::nullopt;',
  )
  assertOrder(
    preservedDetails,
    [
      'TabGroupSidecarHasPreservedEmptyRecord(*sidecar_snapshot)',
      'EmbedderForExtensionWindowId(',
      'IsTabStripModelAuthoritativeForEmbedder(preserved_embedder)',
    ],
    'preserved empty details are hidden from authoritative windows',
  )
  assert.match(
    preservedDetails,
    /IsTabStripModelAuthoritativeForEmbedder\(preserved_embedder\)\) \{\s*return std::nullopt;/,
  )

  const captureEmpty = sliceBetween(
    holder,
    'void WebContentsHolder::StoreEmptyTabGroupSidecarFromLiveTabs(',
    'void WebContentsHolder::\n    RefreshUnsupportedLiveTabGroupSidecarDisplayFallbackOrderFromLiveTabs',
  )
  assertOrder(
    captureEmpty,
    [
      'FirstLiveHolderForTabGroupFromSupportedModel(group_id)',
      'IsTabStripModelAuthoritativeForEmbedder(',
      'ClearTabGroupSidecarPreservedEmptyRecord(entry);',
    ],
    'authoritative group deletion clears rather than captures a reusable live id',
  )
  assert.match(
    captureEmpty,
    /ClearTabGroupSidecarPreservedEmptyRecord\(entry\);\s*return;/,
  )

  const createEmpty = sliceBetween(
    holder,
    'bool WebContentsHolder::CreateEmptyTabGroup(',
    '// static\nbool WebContentsHolder::UngroupTabs(',
  )
  assert.match(createEmpty, /IsTabStripModelAuthoritativeForEmbedder\(embedder\)/)
  assert.match(createEmpty, /Authoritative Chromium tab groups cannot exist without tabs/)

  const groupTabs = sliceBetween(
    holder,
    'bool WebContentsHolder::GroupTabs(',
    '// static\nbool WebContentsHolder::CreateEmptyTabGroup(',
  )
  const nativeGroupCreation = sliceBetween(
    groupTabs,
    'if (tab_strip_model->group_model() &&\n            tab_strip_model->group_model()->ContainsTabGroup(',
    '        if (tab_strip_model->group_model()->ContainsTabGroup(',
  )
  assertOrder(
    nativeGroupCreation,
    [
      'ContainsTabGroup(',
      '} else if (requested_group_id > 0) {',
      'Target native tab group does not exist',
      '} else {',
      'tab_strip_model->AddToGroupForRestore',
    ],
    'only a newly allocated group may use the restore insertion primitive',
  )

  const createHolder = sliceBetween(
    holder,
    'int32_t WebContentsHolder::Create(',
    '// static\nvoid WebContentsHolder::AddRef(',
  )
  assertOrder(
    createHolder,
    [
      'content::BrowserContext* fallback_browser_context =',
      'GetAuthoritativeTabStripModelForEmbedder(embedder_web_contents)',
      'fallback_browser_context = current_tab->GetBrowserContext();',
      'wc_id, detached ? nullptr : embedder_web_contents,',
      'fallback_browser_context, std::move(params)',
    ],
    'partition-less creates inherit the current native tab profile',
  )

  const restore = sliceBetween(
    holder,
    'WebContentsHolder::RestoreWindowSession(',
    '// static\nWebContentsHolder* WebContentsHolder::FromId(',
  )
  assert.match(restore, /emptyLiveGroupUnsupported/)
  assert.match(
    restore,
    /const int32_t requested_group_id =\s*IsTabStripModelAuthoritativeForEmbedder\(embedder\)\s*\? -1/,
  )
})
