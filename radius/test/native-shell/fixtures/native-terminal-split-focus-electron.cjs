/* global require, process, setTimeout, clearTimeout */
/* eslint-disable @typescript-eslint/no-require-imports -- Electron fixture. */
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')
const runDir = process.env.RADIUS_TERMINAL_SPLIT_FOCUS_RUN_DIR
const probe = require(join(runDir, 'window-probe.node'))
const runtime = readFileSync(join(runDir, 'runtime.js'), 'utf8')
const helpers = readFileSync(join(runDir, 'helpers.js'), 'utf8')
const pageUrl = pathToFileURL(join(runDir, 'page.html')).href
app.setPath('userData', join(runDir, 'profile'))
app.on('window-all-closed', () => {})
const report = { cases: [], hiddenWindowsOnly: true, globalInput: false, versions: process.versions }
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(check, label) {
  for (let i = 0; i < 200; i++) { if (await check()) return; await pause(10) }
  throw Error(`Timed out: ${label}`)
}
app.whenReady().then(async () => {
  app.setActivationPolicy('accessory')
  for (const direction of ['right', 'down']) for (const closeIndex of [0, 1]) for (const geometryFirst of [false, true]) {
    const window = new BrowserWindow({ show: false, width: 900, height: 700,
      webPreferences: { contentviewTag: true, nodeIntegration: true, contextIsolation: false },
      browserTabSessionWindow: { version: 3, groups: [], activeTabId: 'a',
        tabs: ['a', 'b'].map(id => ({ id, url: pageUrl })) }, browserTabSessionOptions: { maxTabs: 2 } })
    try {
      await window.loadURL('data:text/html,<input id="host">')
      await waitFor(() => window.getBrowserTabs().length === 2, 'two terminal tabs')
      const tabs = window.getBrowserTabs(), closing = tabs[closeIndex], survivor = tabs[1 - closeIndex]
      const viewports = tabs.map((tab, index) => ({ webContentsHandleId: tab.webContentsHandleId, visible: true,
        bounds: { x: direction === 'right' ? index * 450 : 0, y: direction === 'down' ? index * 350 : 0,
          width: direction === 'right' ? 450 : 900, height: direction === 'down' ? 350 : 700 } }))
      window.setBrowserTabViewports(viewports)
      for (const tab of tabs) await waitFor(() => tab.webContents.executeJavaScript('window.terminalProbe?.ready===true'), 'real Ghostty mounted')
      const retained = await tabs[0].webContents.executeJavaScript('terminalProbe.checkRetention()')
      for (const key of ['sameView', 'selectionSurvived', 'copyPreserved', 'themePreservedState', 'scrollPreserved', 'canvasScaled', 'disposedWithoutHandlers', 'noXterm']) {
        assert.equal(retained[key], true, JSON.stringify(retained))
      }
      assert.equal(retained.engine, 'libghostty-vt')
      assert.equal(retained.pasted, '\x1b[200~pasted\ntext\x1b[201~')
      assert.equal(retained.composed, '日本語')
      assert.match(retained.mouse, /\x1b\[<0;1;1M/)
      await window.webContents.executeJavaScript(`window.webContents.splitTabs(${tabs[0].webContentsHandleId},${tabs[1].webContentsHandleId},{direction:${JSON.stringify(direction)}});true`)
      window.setBrowserTabViewports(viewports)
      assert.equal(window.focusBrowserTabViewport(survivor.webContentsHandleId), true)
      await survivor.webContents.executeJavaScript('terminalProbe.focus();true')
      await waitFor(() => survivor.webContents.executeJavaScript('document.activeElement?.classList.contains("ghostty-terminal-input")'), 'original terminal focused')
      window.setBrowserTabHighlighted(closing.id, true)
      assert.equal(window.focusBrowserTabViewport(closing.webContentsHandleId), true)
      await closing.webContents.executeJavaScript('terminalProbe.focus();true')
      await waitFor(() => closing.webContents.executeJavaScript('document.hasFocus()'), 'closing terminal focused')
      await window.webContents.executeJavaScript(`(() => {
        ${helpers}
        const {focusTerminalContentView,focusNativeContentView,activeGuestFocusCellId,findSlotContainingCell,findLeaf,
          requestBrowserFocus,getBrowserFocusIntent,isCurrentBrowserFocusIntent,resolveActiveGuestFocusMode,
          shouldFocusActiveGuest,shouldFocusCloseSuccessor,reconcileNativeTabHandles}=focusHelpers;
        const React={useCallback:fn=>fn,startTransition:fn=>fn()},enabled=true,webContentsReady=true;
        const getWebContentsNamespace=()=>window.webContents;
        let handles=window.webContents.getAll({adopt:true});
        const manager={list:()=>handles,size:()=>handles.length,has:handle=>handles.includes(handle),
          removeWithoutDestroy:handle=>{handles=handles.filter(item=>item!==handle);return true},
          adopt:handle=>handles.push(handle),foldNativeSnapshotOrder:()=>true,foldNativeSnapshotStates:()=>{},observedState:handle=>handle};
        const managerRef={current:manager},initial=window.webContents.getCurrentWindowSnapshot();
        const activeTabIdRef={current:initial.activeTabId},tabSlotsRef={current:initial.layout},tabGroupsRef={current:[]};
        const nativeTabWindowState={reconcileHandles:input=>reconcileNativeTabHandles(manager,{...input,isClosing:()=>false}),foldAcceptedSnapshot:()=>{}};
        const rendererTabContentRuntimeService={getTearOutInFlightTabIds:()=>new Set()};
        const activeContentViewRegistry={getCell:()=>null,getActive:()=>null,setActiveCellId:()=>{}};
        const pendingActiveGuestFocusRequestRef={current:null},activeGuestFocusRequestIdRef={current:0},activeGuestFocusAttemptRequestIdRef={current:null};
        const provisionalActiveGuestFocusRequestRef={current:null};
        const rendererOmniboxSessionLifecycleService={isPageFocusBlocked:()=>false},rendererOmniboxActivationService={getPendingRequest:()=>null};
        const asTerminalFocusTarget=target=>target,fanOutInternalPageMessage=()=>{};
        let closeHandoffs=0;
        const recordBenchmarkEvent=(event,detail)=>{if(event==='activeGuestFocus.attempt'&&detail.reason==='active-tab-close')closeHandoffs++};
        const recordBenchmarkDuration=()=>{},logTabSelectionDebug=()=>{},stageActiveTabCursor=()=>{},foldWorkspaceSplits=()=>{},
          foldWorkspaceGroups=()=>{},refreshTabPresentation=()=>{},noteAcceptedNativeLayoutRevision=()=>{};
        requestBrowserFocus(initial.activeTabId,'page');
        ${runtime}
        window.splitFocusProbe={snapshot:()=>{const snapshot=window.webContents.getCurrentWindowSnapshot();reconcileNativeWindowHandles(snapshot.ids,snapshot);
          return {intent:getBrowserFocusIntent(),closeHandoffs,activeTabId:activeTabIdRef.current,pending:pendingActiveGuestFocusRequestRef.current!==null}}};
        return true;
      })()`)
      const result = window.closeBrowserTabFastIfNoBeforeUnload(closing.webContentsHandleId, { activateTabId: survivor.webContentsHandleId })
      assert.equal(result.closed, true)
      const applySingleViewport = () => window.setBrowserTabViewports([{ webContentsHandleId: survivor.webContentsHandleId, visible: true,
        bounds: { x: 0, y: 0, width: 900, height: 700 } }])
      if (geometryFirst) applySingleViewport()
      // Deliver the authoritative snapshot first, as the production event race
      // does. No manual focus or synthetic terminal input after this point.
      const handoff = await window.webContents.executeJavaScript('splitFocusProbe.snapshot()')
      if (!geometryFirst) applySingleViewport()
      assert.equal(handoff.intent.targetTabId, survivor.webContentsHandleId, 'close must transfer the input intent even before its IPC acknowledgement')
      assert.equal(handoff.pending, false)
      assert.equal(handoff.closeHandoffs, 1)
      assert.equal((await window.webContents.executeJavaScript('splitFocusProbe.snapshot()')).closeHandoffs, 1)
      await waitFor(() => survivor.webContents.executeJavaScript('document.hasFocus()&&document.activeElement?.classList.contains("ghostty-terminal-input")'), 'surviving xterm input')
      probe.typeKey(window.getNativeWindowHandle(), false)
      await waitFor(() => survivor.webContents.executeJavaScript('terminalProbe.data==="k"'), 'key through native first responder into Ghostty.onData')
        .catch(async error => { throw new Error(`${error.message}: ${JSON.stringify(await survivor.webContents.executeJavaScript('({data:terminalProbe.data,active:document.activeElement?.outerHTML})'))}`) })
      assert.equal(window.isVisible(), false)
      report.cases.push({ direction, closeIndex, geometryFirst, closeHandoffs: handoff.closeHandoffs,
        singleSurvivor: window.getBrowserTabs().length === 1, data: await survivor.webContents.executeJavaScript('terminalProbe.data') })
    } finally { window.destroy() }
  }
  report.passed = true
  finish(0)
}).catch(error => { report.error = error.stack; finish(1) })
const timer = setTimeout(() => { report.error = 'timeout'; finish(1) }, 40_000)
function finish(code) { clearTimeout(timer); writeFileSync(join(runDir, 'result.json'), JSON.stringify(report, null, 2)); app.exit(code) }
