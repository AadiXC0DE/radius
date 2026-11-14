// Demo/test adapter for the actual Radius find-session service and native UI.
// Chromium's PDF viewer deliberately delegates Find to its browser host.
const { nativeTheme } = require('electron');
const { RendererFindInPageService } = require(process.env.PDF_FIND_SERVICE);
const bridge = require(process.env.PDF_FIND_BRIDGE);

module.exports = function installPdfFindHost(win, contents) {
  let listener;
  let state = { visible: false };
  const target = new EventTarget();
  // Electron's legacy findNext option means initialize a NEW session. The
  // Radius .find.start/.next API intentionally presents the opposite naming.
  target.find = {
    start: (text, options) => contents.findInPage(text, { ...options, findNext: true }),
    next: (text, options) => contents.findInPage(text, { ...options, findNext: false }),
    stop: action => contents.stopFindInPage(action),
  };
  const viewport = () => {
    const [width, height] = win.getContentSize();
    // Leave the PDF's floating toolbar unobscured by the host find panel.
    return { x: 0, y: 44, width, height: height - 44 };
  };
  const service = new RendererFindInPageService({
    addWindowEventListener() {}, removeWindowEventListener() {},
    show(request) {
      state = { ...request, visible: true };
      return bridge.showFindInPage(request.sessionId, win.getNativeWindowHandle(),
        JSON.stringify({ ...request, appearance: nativeTheme.shouldUseDarkColors ? 'dark' : 'light' }),
        json => listener?.(JSON.parse(json)));
    },
    update(request) {
      state = { ...state, ...request };
      return bridge.updateFindInPage(request.sessionId, JSON.stringify(request));
    },
    hide(sessionId) {
      state.visible = false;
      const hidden = bridge.hideFindInPage(sessionId);
      if (!contents.isDestroyed()) contents.focus();
      return hidden;
    },
    onNativeEvent(callback) { listener = callback; return () => { listener = null; }; },
  });
  const updateTarget = () => service.updateTarget({
    webContents: target, contentViewElement: null, getViewportRect: viewport,
    targetWebContentsId: contents.id, url: contents.getURL(),
  });
  const found = (_event, result) => {
    const event = new Event('found-in-page');
    Object.defineProperty(event, 'result', { value: result });
    target.dispatchEvent(event);
  };
  const input = (event, key) => {
    if (key.type !== 'keyDown' || key.alt || key.control || !key.meta) return;
    const name = key.key.toLowerCase();
    if ((name === 'f' && !key.shift) || name === 'g') {
      event.preventDefault();
      service.runCommand(name === 'f' ? 'open' : key.shift ? 'previous' : 'next');
    }
  };
  contents.on('found-in-page', found);
  contents.on('before-input-event', input);
  contents.on('did-navigate', updateTarget);
  updateTarget();
  service.start();
  return {
    command: command => service.runCommand(command),
    menuItems: () => [
      {label: 'Find…', accelerator: 'CmdOrCtrl+F', click: () => service.runCommand('open')},
      {label: 'Find Next', accelerator: 'CmdOrCtrl+G', click: () => service.runCommand('next')},
      {label: 'Find Previous', accelerator: 'CmdOrCtrl+Shift+G', click: () => service.runCommand('previous')},
    ],
    state: () => ({ ...state }),
    dispose() {
      service.stop();
      contents.removeListener('found-in-page', found);
      contents.removeListener('before-input-event', input);
      contents.removeListener('did-navigate', updateTarget);
    },
  };
};
