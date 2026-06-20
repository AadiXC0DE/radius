import * as React from 'react'

import { useBookmarkState } from '@renderer/features/bookmarks/hooks/use-bookmark-state'
import { useChooserDialogs } from '@renderer/features/permissions/use-chooser-dialogs'
import { usePermissionPrompts } from '@renderer/features/permissions/use-permission-prompts'
import { type TabSlotLeaf } from '@renderer/features/tabs/lib/tab-slots'
import { parseChatPageUrl } from '@shared/chat/chat-url'
import { isNewtabUrl, NEWTAB_URL, parseTerminalPopoutPageUrl } from '@shared/internal-pages/urls'
import type {
  SplitContentViewClickThroughButton,
  SplitContentViewClickThroughModifier,
} from '@shared/tabs/split-contentview-input'

import { useBrowserShellFrame } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import {
  BrowserCellProvider,
  type BrowserCellChatButton,
  type BrowserCellContextValue,
  type BrowserCellPermissions,
} from '@renderer/features/shell/contexts/browser-cell-context'
import { useChatConversations } from '@renderer/features/chat/context/chat-conversations-context'
import { useBrowserCellActions } from '@renderer/features/shell/hooks/use-browser-cell-actions'
import { BrowserCellTopBar } from '@renderer/features/shell/components/browser-cell-top-bar'
import { BrowserCellContent } from '@renderer/features/shell/components/browser-cell-content'
import { BrowserFrameBenchmarkProfiler } from '@renderer/features/shell/components/browser-frame-benchmark-profiler'
import { recordBenchmarkEvent } from '@renderer/features/tabs/lib/benchmark-diagnostics'
import {
  ProjectGitDiffDockLayout,
  ProjectGitDiffDockProvider,
} from '@renderer/features/project-git/diff/components/project-git-diff-dock'

interface BrowserSplitCellProps {
  leaf: TabSlotLeaf
}

type BrowserSplitCellRenderCauseInputs = Record<string, unknown>

type PendingContentViewClickReplay = {
  button: number
  cellId: string
  clientX: number
  clientY: number
  contentViewLeft: number
  contentViewTop: number
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  pointerId: number
  webContents: ElectronWebContents | null
}

type SplitDebugWindow = Window & {
  __browserShellSplitDebugLogRunId?: string
}

function logSplitInputDebug(
  _location: string,
  _message: string,
  _data: BrowserSplitCellRenderCauseInputs = {},
): void {}

function useBrowserSplitCellRenderCauseDiagnostics(
  inputs: BrowserSplitCellRenderCauseInputs,
): void {
  const previousInputsRef = React.useRef<BrowserSplitCellRenderCauseInputs | null>(null)
  if (window.browserShell?.isTestBridgeEnabled !== true) {
    previousInputsRef.current = inputs
    return
  }
  const previousInputs = previousInputsRef.current

  if (previousInputs === null) {
    recordBenchmarkEvent('browserSplitCell.render.cause.initial')
  } else {
    let changed = false
    for (const [key, value] of Object.entries(inputs)) {
      if (previousInputs[key] === value) continue
      changed = true
      recordBenchmarkEvent(`browserSplitCell.render.cause.${key}`)
    }
    if (!changed) {
      recordBenchmarkEvent('browserSplitCell.render.cause.noTrackedInput')
    }
  }

  previousInputsRef.current = inputs
}

function getSplitCellEventTarget(target: EventTarget | null): Element | null {
  return target instanceof Element ? target : null
}

function getContentViewEventTarget(target: EventTarget | null): Element | null {
  return getSplitCellEventTarget(target)?.closest('contentview') ?? null
}

function focusContentViewEventTarget(target: Element | null): boolean {
  const contentView = target as (Element & { focusGuest?: () => boolean }) | null
  if (typeof contentView?.focusGuest !== 'function') return false
  return contentView.focusGuest()
}

function splitClickThroughButton(button: number): SplitContentViewClickThroughButton {
  if (button === 1) return 'middle'
  if (button === 2) return 'right'
  return 'left'
}

function splitClickThroughModifiers(
  request: PendingContentViewClickReplay,
): SplitContentViewClickThroughModifier[] {
  const modifiers: SplitContentViewClickThroughModifier[] = []
  if (request.shiftKey) modifiers.push('shift')
  if (request.ctrlKey) modifiers.push('control')
  if (request.altKey) modifiers.push('alt')
  if (request.metaKey) modifiers.push('meta')
  return modifiers
}

function splitDebugRunId(): string | undefined {
  return (window as SplitDebugWindow).__browserShellSplitDebugLogRunId
}

function guestClickPoint(request: PendingContentViewClickReplay): { x: number; y: number } {
  return {
    x: Math.round(request.clientX - request.contentViewLeft),
    y: Math.round(request.clientY - request.contentViewTop),
  }
}

function buildGuestClickReplayScript(request: PendingContentViewClickReplay): string {
  const { x: guestX, y: guestY } = guestClickPoint(request)
  const init = {
    altKey: request.altKey,
    button: request.button,
    clientX: guestX,
    clientY: guestY,
    ctrlKey: request.ctrlKey,
    metaKey: request.metaKey,
    shiftKey: request.shiftKey,
  }
  return `(() => {
    const init = ${JSON.stringify(init)};
    const target = document.elementFromPoint(init.clientX, init.clientY);
    if (!target) return { delivered: false, reason: 'missing-target', x: init.clientX, y: init.clientY };
    const summarize = (node) => {
      if (!(node instanceof Element)) return null;
      return {
        tag: node.tagName,
        id: node.id || '',
        className: typeof node.className === 'string' ? node.className : '',
        text: (node.textContent || '').trim().slice(0, 80),
      };
    };
    const common = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: init.clientX,
      clientY: init.clientY,
      screenX: init.clientX,
      screenY: init.clientY,
      button: init.button,
      ctrlKey: init.ctrlKey,
      metaKey: init.metaKey,
      shiftKey: init.shiftKey,
      altKey: init.altKey,
    };
    const fireMouse = (type, buttons, detail = 0) => {
      target.dispatchEvent(new MouseEvent(type, { ...common, buttons, detail }));
    };
    const firePointer = (type, buttons, pressure) => {
      if (typeof PointerEvent !== 'function') return;
      target.dispatchEvent(new PointerEvent(type, {
        ...common,
        buttons,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        width: 1,
        height: 1,
        pressure,
      }));
    };
    firePointer('pointerover', 0, 0);
    fireMouse('mouseover', 0);
    firePointer('pointermove', 0, 0);
    fireMouse('mousemove', 0);
    firePointer('pointerdown', 1, 0.5);
    fireMouse('mousedown', 1);
    if (target instanceof HTMLElement && typeof target.focus === 'function') {
      try { target.focus({ preventScroll: true }); } catch {}
    }
    firePointer('pointerup', 0, 0);
    fireMouse('mouseup', 0);
    fireMouse('click', 0, 1);
    return {
      delivered: true,
      x: init.clientX,
      y: init.clientY,
      target: summarize(target),
      activeElement: summarize(document.activeElement),
    };
  })()`
}

function replayGuestClick(request: PendingContentViewClickReplay): void {
  if (typeof request.webContents?.executeJavaScript !== 'function') return
  logSplitInputDebug('domReplay.start', 'Falling back to renderer DOM click replay', {
    cellId: request.cellId,
    guestPoint: guestClickPoint(request),
    targetWebContentsId: request.webContents?.id ?? null,
  })
  void request.webContents.executeJavaScript(buildGuestClickReplayScript(request))
    .then((result) => {
      recordBenchmarkEvent('[CV][H8][H9] browserSplitCell.clickReplay.result', {
        cellId: request.cellId,
        result: result as BrowserSplitCellRenderCauseInputs,
      })
      logSplitInputDebug('domReplay.result', 'Renderer DOM click replay completed', {
        cellId: request.cellId,
        result: result as BrowserSplitCellRenderCauseInputs,
      })
    })
    .catch((error: unknown) => {
      recordBenchmarkEvent('[CV][H8][H9] browserSplitCell.clickReplay.error', {
        cellId: request.cellId,
        error: error instanceof Error ? error.message : String(error),
      })
      logSplitInputDebug('domReplay.error', 'Renderer DOM click replay failed', {
        cellId: request.cellId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
}

async function dispatchNativeGuestClick(
  request: PendingContentViewClickReplay,
): Promise<boolean> {
  const dispatchClickThrough = window.browserShell?.dispatchSplitContentViewClickThrough
  const targetWebContentsId = request.webContents?.id
  const { x: guestX, y: guestY } = guestClickPoint(request)
  logSplitInputDebug('nativeReplay.prepare', 'Preparing native split contentview click-through', {
    button: splitClickThroughButton(request.button),
    cellId: request.cellId,
    guestX,
    guestY,
    hasApi: typeof dispatchClickThrough === 'function',
    hostX: Math.round(request.clientX),
    hostY: Math.round(request.clientY),
    modifiers: splitClickThroughModifiers(request),
    targetWebContentsId: targetWebContentsId ?? null,
  })
  if (typeof dispatchClickThrough !== 'function' || typeof targetWebContentsId !== 'number') {
    recordBenchmarkEvent('[CV][H13] browserSplitCell.nativeClickReplay.unavailable', {
      cellId: request.cellId,
      hasApi: typeof dispatchClickThrough === 'function',
      hasTargetWebContentsId: typeof targetWebContentsId === 'number',
      targetWebContentsId,
    })
    logSplitInputDebug('nativeReplay.unavailable', 'Native click-through API was unavailable', {
      cellId: request.cellId,
      hasApi: typeof dispatchClickThrough === 'function',
      hasTargetWebContentsId: typeof targetWebContentsId === 'number',
      targetWebContentsId: targetWebContentsId ?? null,
    })
    return false
  }

  const clickThroughRequest = {
    button: splitClickThroughButton(request.button),
    clickCount: 1,
    guestX,
    guestY,
    hostX: Math.round(request.clientX),
    hostY: Math.round(request.clientY),
    modifiers: splitClickThroughModifiers(request),
    runId: splitDebugRunId(),
    targetWebContentsId,
  }
  logSplitInputDebug('nativeReplay.invoke', 'Invoking preload/native split click-through bridge', {
    cellId: request.cellId,
    request: clickThroughRequest,
  })
  const response = await dispatchClickThrough(clickThroughRequest)
  recordBenchmarkEvent('[CV][H13] browserSplitCell.nativeClickReplay.result', {
    cellId: request.cellId,
    guestX,
    guestY,
    hostX: Math.round(request.clientX),
    hostY: Math.round(request.clientY),
    response,
    targetWebContentsId,
  })
  logSplitInputDebug('nativeReplay.result', 'Native split click-through bridge returned', {
    cellId: request.cellId,
    response,
    targetWebContentsId,
  })
  return response.ok
}

function replayGuestClickThrough(request: PendingContentViewClickReplay): void {
  void dispatchNativeGuestClick(request)
    .then((dispatched) => {
      if (dispatched) return
      recordBenchmarkEvent('[CV][H13] browserSplitCell.nativeClickReplay.fallback', {
        cellId: request.cellId,
      })
      logSplitInputDebug('nativeReplay.fallback', 'Native replay did not dispatch, falling back to DOM replay', {
        cellId: request.cellId,
      })
      replayGuestClick(request)
    })
    .catch((error: unknown) => {
      recordBenchmarkEvent('[CV][H13] browserSplitCell.nativeClickReplay.error', {
        cellId: request.cellId,
        error: error instanceof Error ? error.message : String(error),
      })
      logSplitInputDebug('nativeReplay.error', 'Native replay threw, falling back to DOM replay', {
        cellId: request.cellId,
        error: error instanceof Error ? error.message : String(error),
      })
      replayGuestClick(request)
    })
}

function summarizeSplitCellEventTarget(target: Element | null) {
  if (!target) {
    return {
      ariaHasPopup: '',
      role: '',
      targetClassName: '',
      targetTagName: '',
    }
  }
  return {
    ariaHasPopup: target.getAttribute('aria-haspopup') ?? '',
    role: target.getAttribute('role') ?? '',
    targetClassName: typeof target.className === 'string' ? target.className : '',
    targetTagName: target.tagName,
  }
}

/**
 * Hosts a single split-tree leaf: builds the per-cell context value
 * and renders the top bar + content. The bound `<contentview>`
 * element is owned by `BrowserCellContent` and registered with the
 * active-contentview registry via `bindContentView`; the cell itself
 * holds no element state and no reconciliation effects.
 *
 * Find-in-page lives at the frame level
 * (`<FindInPageSessionController />`) since there's only one focused
 * cell at a time.
 */
export const BrowserSplitCell = React.memo(function BrowserSplitCell({
  leaf,
}: BrowserSplitCellProps) {
  const frame = useBrowserShellFrame()
  const {
    activeCellId,
    activeTabId,
    browserFallback,
    bindContentView: bindFrameContentView,
    chatButtonAvailable,
    closeCell,
    firstVisibleCellId,
    focusCell,
    getWebContentsById,
    htmlFullscreenWebContentsId,
    isSplit,
    lastVisibleCellId,
    reserveChatButtonSlot,
    tabs,
    toggleChatPanel,
  } = frame
  const { tabExtrasById } = useChatConversations()
  const tab = tabs.find((candidate) => candidate.tabId === leaf.tabId) ?? null
  const tabExtras = tabExtrasById[leaf.tabId]
  const webContents = getWebContentsById(leaf.tabId)
  const isHtmlFullscreen = Boolean(
    webContents && htmlFullscreenWebContentsId === webContents.id,
  )
  const isFocused =
    activeCellId === leaf.id ||
    (!activeCellId && activeTabId === leaf.tabId)
  const isFirstVisible = leaf.id === firstVisibleCellId
  const isLastVisible = leaf.id === lastVisibleCellId

  const contentContainerRef = React.useRef<HTMLDivElement | null>(null)

  const pendingPermissionState = usePermissionPrompts(
    webContents as Parameters<typeof usePermissionPrompts>[0],
  )
  useChooserDialogs(webContents as Parameters<typeof useChooserDialogs>[0])
  const bookmark = useBookmarkState(
    webContents as Parameters<typeof useBookmarkState>[0],
    tab?.url ?? '',
    tab?.title ?? '',
  )

  const cellUrl = tab?.url?.trim() || (isFocused ? browserFallback.url : NEWTAB_URL)
  const chatId = parseChatPageUrl(cellUrl)
  const isNewtab = isNewtabUrl(cellUrl)
  const terminalPopout = parseTerminalPopoutPageUrl(cellUrl)
  const attachedProjectPath = tabExtras?.projectPath?.trim() || null
  const attachedProjectLabel = tabExtras?.projectLabel?.trim() || null
  const diffDockEnabled = Boolean((chatId !== null || isNewtab) && attachedProjectPath)

  const latestLeafIdRef = React.useRef(leaf.id)
  latestLeafIdRef.current = leaf.id
  const latestActiveCellIdRef = React.useRef(activeCellId)
  latestActiveCellIdRef.current = activeCellId
  const latestActiveTabIdRef = React.useRef(activeTabId)
  latestActiveTabIdRef.current = activeTabId
  const focusCellRef = React.useRef(focusCell)
  focusCellRef.current = focusCell
  const closeCellRef = React.useRef(closeCell)
  closeCellRef.current = closeCell
  const latestWebContentsRef = React.useRef(webContents)
  latestWebContentsRef.current = webContents
  const pendingContentViewClickReplayRef = React.useRef<PendingContentViewClickReplay | null>(null)

  const focusLatestCell = React.useCallback((source: string) => {
    recordBenchmarkEvent('[CV][H1][H3] browserSplitCell.focusCell', {
      activeCellId: latestActiveCellIdRef.current,
      activeTabId: latestActiveTabIdRef.current,
      cellId: latestLeafIdRef.current,
      source,
    })
    logSplitInputDebug('focusLatestCell', 'Focusing split cell from host renderer', {
      activeCellId: latestActiveCellIdRef.current,
      activeTabId: latestActiveTabIdRef.current,
      cellId: latestLeafIdRef.current,
      source,
    })
    focusCellRef.current(latestLeafIdRef.current)
  }, [])

  const handlePointerDownCapture = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const target = getSplitCellEventTarget(event.target)
    const contentViewTarget = getContentViewEventTarget(event.target)
    recordBenchmarkEvent('[CV][H1][H4] browserSplitCell.pointerDownCapture', {
      activeCellId: latestActiveCellIdRef.current,
      activeTabId: latestActiveTabIdRef.current,
      button: event.button,
      cellId: latestLeafIdRef.current,
      isContentViewTarget: Boolean(contentViewTarget),
      pointerType: event.pointerType,
      ...summarizeSplitCellEventTarget(target),
    })
    logSplitInputDebug('pointerDownCapture', 'Host renderer captured pointerdown in split cell', {
      activeCellId: latestActiveCellIdRef.current,
      activeTabId: latestActiveTabIdRef.current,
      button: event.button,
      cellId: latestLeafIdRef.current,
      clientX: event.clientX,
      clientY: event.clientY,
      isContentViewTarget: Boolean(contentViewTarget),
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      targetSummary: summarizeSplitCellEventTarget(target),
    })
    if (contentViewTarget) {
      const cellAlreadyFocused = latestActiveCellIdRef.current === latestLeafIdRef.current
      const shouldFocusForClickThrough = event.button === 0 && !cellAlreadyFocused
      const focusedGuest = shouldFocusForClickThrough
        ? focusContentViewEventTarget(contentViewTarget)
        : false
      const rect = contentViewTarget.getBoundingClientRect()
      if (shouldFocusForClickThrough) {
        pendingContentViewClickReplayRef.current = {
          altKey: event.altKey,
          button: event.button,
          cellId: latestLeafIdRef.current,
          clientX: event.clientX,
          clientY: event.clientY,
          contentViewLeft: rect.left,
          contentViewTop: rect.top,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          pointerId: event.pointerId,
          shiftKey: event.shiftKey,
          webContents: latestWebContentsRef.current,
        }
        logSplitInputDebug('pendingReplay.set', 'Stored inactive split click-through request', {
          cellId: latestLeafIdRef.current,
          clientX: event.clientX,
          clientY: event.clientY,
          contentViewRect: {
            height: Math.round(rect.height),
            left: Math.round(rect.left),
            top: Math.round(rect.top),
            width: Math.round(rect.width),
          },
          guestPoint: {
            x: Math.round(event.clientX - rect.left),
            y: Math.round(event.clientY - rect.top),
          },
          targetWebContentsId: latestWebContentsRef.current?.id ?? null,
        })
      } else {
        pendingContentViewClickReplayRef.current = null
        logSplitInputDebug('pendingReplay.clear', 'No inactive split click-through needed for pointerdown', {
          cellAlreadyFocused,
          cellId: latestLeafIdRef.current,
          shouldFocusForClickThrough,
        })
      }
      recordBenchmarkEvent('[CV][H8][H9] browserSplitCell.contentViewPointerDownFocus', {
        activeCellId: latestActiveCellIdRef.current,
        activeTabId: latestActiveTabIdRef.current,
        button: event.button,
        cellAlreadyFocused,
        cellId: latestLeafIdRef.current,
        focusedGuest,
        pointerType: event.pointerType,
        shouldFocusForClickThrough,
        ...summarizeSplitCellEventTarget(target),
      })
      logSplitInputDebug('contentViewPointerDownFocus', 'Evaluated contentview pointerdown focus/click-through', {
        activeCellId: latestActiveCellIdRef.current,
        activeTabId: latestActiveTabIdRef.current,
        button: event.button,
        cellAlreadyFocused,
        cellId: latestLeafIdRef.current,
        focusedGuest,
        shouldFocusForClickThrough,
        targetWebContentsId: latestWebContentsRef.current?.id ?? null,
      })
      if (shouldFocusForClickThrough) {
        focusLatestCell('contentview-pointer-down-capture')
      }
      return
    }
    focusLatestCell('pointer-down-capture')
  }, [focusLatestCell])

  const handlePointerUpCapture = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const pending = pendingContentViewClickReplayRef.current
    pendingContentViewClickReplayRef.current = null
    const target = getSplitCellEventTarget(event.target)
    const contentViewTarget = getContentViewEventTarget(event.target)
    logSplitInputDebug('pointerUpCapture.entry', 'Host renderer captured pointerup in split cell', {
      button: event.button,
      cellId: latestLeafIdRef.current,
      clientX: event.clientX,
      clientY: event.clientY,
      hasContentViewTarget: Boolean(contentViewTarget),
      hasPendingReplay: Boolean(pending),
      pointerId: event.pointerId,
      targetSummary: summarizeSplitCellEventTarget(target),
    })
    if (!pending || !contentViewTarget) return
    const movementX = Math.abs(event.clientX - pending.clientX)
    const movementY = Math.abs(event.clientY - pending.clientY)
    const shouldReplay =
      event.button === pending.button &&
      event.pointerId === pending.pointerId &&
      latestLeafIdRef.current === pending.cellId &&
      movementX <= 4 &&
      movementY <= 4
    recordBenchmarkEvent('[CV][H8][H9] browserSplitCell.clickReplay.pointerUp', {
      activeCellId: latestActiveCellIdRef.current,
      activeTabId: latestActiveTabIdRef.current,
      button: event.button,
      cellId: latestLeafIdRef.current,
      movementX,
      movementY,
      shouldReplay,
      ...summarizeSplitCellEventTarget(target),
    })
    logSplitInputDebug('pointerUpCapture.decision', 'Evaluated inactive split click-through replay on pointerup', {
      activeCellId: latestActiveCellIdRef.current,
      activeTabId: latestActiveTabIdRef.current,
      button: event.button,
      cellId: latestLeafIdRef.current,
      movementX,
      movementY,
      pending: {
        button: pending.button,
        cellId: pending.cellId,
        clientX: pending.clientX,
        clientY: pending.clientY,
        pointerId: pending.pointerId,
        targetWebContentsId: pending.webContents?.id ?? null,
      },
      shouldReplay,
    })
    if (shouldReplay) {
      window.setTimeout(() => replayGuestClickThrough(pending), 0)
    }
  }, [])

  const handleFocusCapture = React.useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const target = getSplitCellEventTarget(event.target)
    const contentViewTarget = getContentViewEventTarget(event.target)
    recordBenchmarkEvent('[CV][H5][H7] browserSplitCell.focusCapture', {
      activeCellId: latestActiveCellIdRef.current,
      activeTabId: latestActiveTabIdRef.current,
      cellId: latestLeafIdRef.current,
      isContentViewTarget: Boolean(contentViewTarget),
      ...summarizeSplitCellEventTarget(target),
    })
    if (contentViewTarget) return
    focusLatestCell('focus-capture')
  }, [focusLatestCell])

  const requestFocus = React.useCallback(() => {
    focusLatestCell('guest-focus-request')
  }, [focusLatestCell])

  const closeSplit = React.useCallback(() => {
    closeCellRef.current(latestLeafIdRef.current)
  }, [])

  const bindContentView = React.useCallback(
    (element: ContentViewElement | null) => {
      bindFrameContentView(leaf.id, element)
    },
    [bindFrameContentView, leaf.id],
  )

  const actions = useBrowserCellActions({
    tabId: leaf.tabId,
    tab,
    isActiveFocused: isFocused && leaf.tabId === activeTabId,
  })

  const chatButtonEligible =
    isLastVisible && chatButtonAvailable && !chatId && !isNewtab && !terminalPopout
  const chatButtonReserveSlot =
    isLastVisible && reserveChatButtonSlot && !chatId && !isNewtab && !terminalPopout

  const handleChatButtonToggle = React.useCallback(() => {
    toggleChatPanel()
  }, [toggleChatPanel])

  const chatButton = React.useMemo<BrowserCellChatButton>(
    () => ({
      eligible: chatButtonEligible,
      reserveSlot: chatButtonReserveSlot,
      onToggle: chatButtonEligible ? handleChatButtonToggle : undefined,
    }),
    [chatButtonEligible, chatButtonReserveSlot, handleChatButtonToggle],
  )

  const permissions = React.useMemo<BrowserCellPermissions>(
    () => ({
      pending: isFocused ? pendingPermissionState.pending : null,
      registerAnchor: isFocused ? pendingPermissionState.registerAnchor : undefined,
    }),
    [isFocused, pendingPermissionState.pending, pendingPermissionState.registerAnchor],
  )

  const cellValue = React.useMemo<BrowserCellContextValue>(
    () => ({
      leaf,
      tab,
      webContents,
      contentContainerRef,
      isFocused,
      isFirstVisible,
      isLastVisible,
      isSplit,
      cellUrl,
      chatId,
      actions,
      permissions,
      bookmark,
      chatButton,
      bindContentView,
      requestFocus,
      closeSplit,
    }),
    [
      actions,
      bindContentView,
      bookmark,
      cellUrl,
      chatButton,
      chatId,
      closeSplit,
      isFirstVisible,
      isFocused,
      isLastVisible,
      isSplit,
      leaf,
      permissions,
      requestFocus,
      tab,
      webContents,
    ],
  )

  useBrowserSplitCellRenderCauseDiagnostics({
    leaf,
    tab,
    webContents,
    isFocused,
    isFirstVisible,
    isLastVisible,
    frameIsSplit: isSplit,
    cellUrl,
    chatId,
    actions,
    permissions,
    bookmark,
    chatButton,
    bindContentView,
    requestFocus,
    closeSplit,
    cellValue,
  })

  return (
    <BrowserCellProvider value={cellValue}>
      <ProjectGitDiffDockProvider
        browserTabId={leaf.tabId}
        enabled={diffDockEnabled}
        projectPath={attachedProjectPath}
        projectLabel={attachedProjectLabel}
      >
        <BrowserFrameBenchmarkProfiler id="Cell">
          <div
            className="browser-split-cell"
            data-focused={isFocused ? 'true' : 'false'}
            data-html-fullscreen={isHtmlFullscreen ? 'true' : 'false'}
            data-last-visible={isLastVisible ? 'true' : 'false'}
            data-split={isSplit ? 'true' : 'false'}
            onPointerDownCapture={handlePointerDownCapture}
            onPointerUpCapture={handlePointerUpCapture}
            onFocusCapture={handleFocusCapture}
          >
            <ProjectGitDiffDockLayout>
              {frame.chromeVisible ? (
                <BrowserFrameBenchmarkProfiler id="CellTopBar">
                  <BrowserCellTopBar />
                </BrowserFrameBenchmarkProfiler>
              ) : null}
              <BrowserFrameBenchmarkProfiler id="CellContent">
                <BrowserCellContent />
              </BrowserFrameBenchmarkProfiler>
            </ProjectGitDiffDockLayout>
          </div>
        </BrowserFrameBenchmarkProfiler>
      </ProjectGitDiffDockProvider>
    </BrowserCellProvider>
  )
})
