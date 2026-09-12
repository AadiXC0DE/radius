/* eslint-disable */
(() => {
  'use strict';
  const RADIUS_CORE_EXTENSION_HOST = '__RADIUS_CORE_EXTENSION_ID__';
  const CHANNEL = '__electron_contentview_internal_page__';
  const META_NAME = 'electron-contentview-page-config';
  const TO_HOST_EVENT = '__electron_contentview_internal_page_to_host__';
  const TO_HOST_ATTRIBUTE = 'data-electron-contentview-page-message';
  const REQUEST_READY_EVENT = '__electron_contentview_internal_page_request_ready__';
  try {
    if (
      window.location.protocol !== 'chrome-extension:' ||
      window.location.hostname !== RADIUS_CORE_EXTENSION_HOST
    ) {
      return;
    }
  } catch (_) {
    return;
  }
  const hostBridgeRef = (typeof globalThis !== 'undefined' && globalThis.hostBridge)
    ? globalThis.hostBridge
    : (typeof hostBridge !== 'undefined' ? hostBridge : null);
  function getIpcRenderer() {
    try {
      if (typeof require !== 'function') return null;
      const electron = require('electron');
      return electron && electron.ipcRenderer ? electron.ipcRenderer : null;
    } catch (_) {
      return null;
    }
  }
  const ipcRendererRef = getIpcRenderer();
  (() => {
    let electron = null;
    try {
      if (typeof require === 'function') electron = require('electron');
    } catch (_) {
      return;
    }
    const webUtils = electron && electron.webUtils;
    if (!webUtils || typeof webUtils.getPathForFile !== 'function') return;
    const getPathForFile = (file) => {
      try {
        return webUtils.getPathForFile(file);
      } catch (_) {
        return '';
      }
    };
    try {
      if (electron.contextBridge && typeof electron.contextBridge.exposeInMainWorld === 'function') {
        electron.contextBridge.exposeInMainWorld('radiusGetPathForFile', getPathForFile);
        return;
      }
    } catch (_) {}
    try {
      window.radiusGetPathForFile = getPathForFile;
    } catch (_) {}
  })();
  if (
    (!hostBridgeRef || typeof hostBridgeRef.send !== 'function') &&
    (!ipcRendererRef || typeof ipcRendererRef.sendToHost !== 'function')
  ) {
    return;
  }
  let cachedPageInfo = null;
  let sentReady = false;
  let lastPageMessageSequence = null;
  function readPageInfo() {
    const meta = document.querySelector('meta[name="' + META_NAME + '"]');
    const raw = meta && meta.getAttribute('content');
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }
  function getPageInfo() {
    if (!cachedPageInfo) cachedPageInfo = readPageInfo();
    return cachedPageInfo;
  }
  function emitToHost(payload) {
    if (hostBridgeRef && typeof hostBridgeRef.send === 'function') {
      hostBridgeRef.send(CHANNEL, payload);
      return;
    }
    ipcRendererRef.sendToHost(CHANNEL, payload);
  }
  function maybeEmitReady() {
    if (sentReady) return;
    const page = getPageInfo();
    if (!page) return;
    sentReady = true;
    emitToHost({ kind: 'ready', page });
  }
  function emitPageMessage(data) {
    if (!data || data.__contentViewInternalPageEvent !== TO_HOST_EVENT) return;
    if (data.sequence && data.sequence === lastPageMessageSequence) return;
    if (data.sequence) lastPageMessageSequence = data.sequence;
    const page = getPageInfo();
    if (!page) return;
    const channel = typeof data.channel === 'string' ? data.channel : '';
    if (!channel || page.allowedPageChannels.indexOf(channel) === -1) return;
    emitToHost({ kind: 'message', channel, args: data.payload, page });
  }
  function readAttributeMessage() {
    const root = document.documentElement;
    if (!root || !root.getAttribute) return;
    const raw = root.getAttribute(TO_HOST_ATTRIBUTE);
    if (!raw) return;
    try {
      emitPageMessage(JSON.parse(raw));
    } catch (_) {}
  }
  window.addEventListener('message', (event) => {
    if (event.source && event.source !== window) {
      try {
        if (event.origin !== window.location.origin) return;
      } catch (_) {
        return;
      }
    }
    emitPageMessage(event.data);
  });
  window.addEventListener(TO_HOST_EVENT, (event) => {
    emitPageMessage(event && event.detail);
  });
  if (typeof MutationObserver === 'function') {
    const installObserver = () => {
      if (!document.documentElement) return;
      const observer = new MutationObserver(() => readAttributeMessage());
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: [TO_HOST_ATTRIBUTE],
      });
      readAttributeMessage();
    };
    if (document.documentElement) {
      installObserver();
    } else {
      document.addEventListener('DOMContentLoaded', installObserver, { once: true });
    }
  }
  function reannounceReady() {
    // Interactive can precede deferred modules and DOMContentLoaded.
    if (!sentReady) return;
    sentReady = false;
    maybeEmitReady();
  }
  window.addEventListener(REQUEST_READY_EVENT, reannounceReady);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) reannounceReady();
  });
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', maybeEmitReady, { once: true });
  } else {
    maybeEmitReady();
  }
})();
