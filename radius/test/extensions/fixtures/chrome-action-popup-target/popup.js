/* global chrome, document, window, URL, URLSearchParams */

async function runCaptureProbe() {
  const result = {
    ok: false,
    tabs: [],
    frames: [],
    scripting: null,
    debuggerEvaluation: null,
  };

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    result.tabs = tabs.map((tab) => ({
      id: tab.id,
      windowId: tab.windowId,
      active: tab.active,
      url: tab.url,
    }));

    const target = tabs[0];
    if (!target || typeof target.id !== 'number') {
      throw new Error('Missing active current-window tab for popup capture.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const context = canvas.getContext('2d');
    context.fillStyle = '#1199ff';
    context.fillRect(0, 0, 16, 16);
    context.fillStyle = '#ffffff';
    context.fillRect(4, 4, 8, 8);
    await chrome.action.setIcon({
      tabId: target.id,
      imageData: context.getImageData(0, 0, 16, 16),
    });
    result.setIcon = { ok: true };

    const redirectUrl = chrome.identity.getRedirectURL('provider_cb');
    result.identity = {
      apiType: typeof chrome.identity.launchWebAuthFlow,
      redirectUrl,
    };
    const authProbeUrl = new URLSearchParams(window.location.search).get('authProbeUrl');
    if (authProbeUrl) {
      const authUrl = new URL(authProbeUrl);
      authUrl.searchParams.set('redirect_uri', redirectUrl);
      authUrl.searchParams.set('state', 'chrome-action-popup-target');
      result.identity.launchResponseUrl = await chrome.identity.launchWebAuthFlow({
        interactive: true,
        url: authUrl.toString(),
      });
    }

    const [scriptingResult] = await chrome.scripting.executeScript({
      target: { tabId: target.id },
      func: () => ({
        href: window.location.href,
        title: document.title,
        bodyText: document.body?.textContent || '',
      }),
    });
    result.scripting = scriptingResult?.result ?? null;

    const [domResult] = await chrome.scripting.executeScript({
      target: { tabId: target.id },
      func: () => {
        const host = document.createElement('div');
        host.id = 'closed-shadow-host';
        const shadowRoot = host.attachShadow({ mode: 'closed' });
        shadowRoot.textContent = 'closed shadow content';
        document.body.append(host);

        const exposedRoot = chrome.dom.openOrClosedShadowRoot(host);
        host.remove();
        return {
          apiType: typeof chrome.dom.openOrClosedShadowRoot,
          closedRootText: exposedRoot?.textContent ?? null,
          hostShadowRootVisible: host.shadowRoot !== null,
        };
      },
    });
    result.dom = domResult?.result ?? null;

    result.frames = await chrome.webNavigation.getAllFrames({ tabId: target.id });

    result.lastCommand = await chrome.runtime.sendMessage({ method: 'getLastCommand' });

    await chrome.debugger.attach({ tabId: target.id }, '1.3');
    try {
      await chrome.debugger.sendCommand({ tabId: target.id }, 'Runtime.enable');
      const evaluation = await chrome.debugger.sendCommand(
        { tabId: target.id },
        'Runtime.evaluate',
        {
          expression: '({ href: window.location.href, title: document.title, bodyText: document.body && document.body.textContent || "" })',
          returnByValue: true,
        },
      );
      result.debuggerEvaluation = evaluation?.result?.value ?? null;
    } finally {
      await chrome.debugger.detach({ tabId: target.id });
    }

    result.ok = true;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
  }

  document.documentElement.dataset.captureProbeDone = 'true';
  return result;
}

window.__captureProbe = runCaptureProbe();
