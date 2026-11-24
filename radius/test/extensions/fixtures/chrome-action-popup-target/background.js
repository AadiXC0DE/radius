/* global chrome */

chrome.commands.onCommand.addListener((commandName, tab) => {
  chrome.storage.local.set({
    lastCommand: {
      commandName,
      tabId: tab?.id ?? null,
      windowId: tab?.windowId ?? null,
      url: tab?.url ?? null,
    },
  });
});

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request?.method !== 'getLastCommand') return false;

  chrome.storage.local.get('lastCommand').then(({ lastCommand }) => {
    sendResponse(lastCommand ?? null);
  });
  return true;
});
