import '@sentry/electron/preload'
import { contextBridge } from 'electron'
import { browserShell } from '@preload/lib/browser-shell'

contextBridge.exposeInMainWorld('browserShell', browserShell)
