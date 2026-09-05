import { showBrowserMessageBox } from '@main/features/dialogs/native-browser-dialog'
import { BrowserWindow, ipcMain } from 'electron'

import {
  SECURITY_INTERSTITIAL_SHOW_CHANNEL,
  type BrowserShellSecurityInterstitialRequest,
  type BrowserShellSecurityInterstitialResponse,
} from '@shared/security/contracts'

function displayHost(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url || 'this site'
  }
}

function certificateDetail(request: BrowserShellSecurityInterstitialRequest): string {
  const lines = [
    `${displayHost(request.url)} presented a certificate Chromium could not verify.`,
  ]
  if (request.certError) lines.push(`Error: ${request.certError}`)
  if (request.certInfo?.issuer) lines.push(`Issuer: ${request.certInfo.issuer}`)
  if (request.certInfo?.subject) lines.push(`Subject: ${request.certInfo.subject}`)
  if (request.strictEnforcement) {
    lines.push('This origin is using strict transport security.')
  }
  return lines.join('\n')
}

function httpsOnlyDetail(request: BrowserShellSecurityInterstitialRequest): string {
  const lines = [
    `Chromium could not establish a secure HTTPS connection to ${displayHost(request.url)}.`,
  ]
  if (request.upgradedUrl) lines.push(`Attempted HTTPS URL: ${request.upgradedUrl}`)
  if (request.fallbackUrl) lines.push(`HTTP fallback URL: ${request.fallbackUrl}`)
  if (request.mode) lines.push(`Mode: ${request.mode}`)
  if (typeof request.netErrorCode === 'number') {
    lines.push(`Network error: ${request.netErrorCode}`)
  }
  return lines.join('\n')
}

function insecureFormDetail(request: BrowserShellSecurityInterstitialRequest): string {
  const lines = [
    `A secure page is trying to submit a form to an insecure HTTP endpoint.`,
  ]
  if (request.sourceOrigin) lines.push(`Page origin: ${request.sourceOrigin}`)
  if (request.formAction) lines.push(`Form action: ${request.formAction}`)
  return lines.join('\n')
}

function maliciousSiteDetail(request: BrowserShellSecurityInterstitialRequest): string {
  const lines = [
    `${displayHost(request.url)} was blocked by the configured threat protection provider.`,
  ]
  if (request.threat) lines.push(`Threat: ${request.threat}`)
  return lines.join('\n')
}

function lookalikeUrlDetail(request: BrowserShellSecurityInterstitialRequest): string {
  const lines = [
    `${displayHost(request.url)} looks similar to a site users commonly intend to visit.`,
  ]
  if (request.suggestedUrl) lines.push(`Suggested URL: ${request.suggestedUrl}`)
  if (request.lookalikeTarget) lines.push(`Matched target: ${request.lookalikeTarget}`)
  return lines.join('\n')
}

export async function showSecurityInterstitialDialog(
  sourceWindow: BrowserWindow,
  request: BrowserShellSecurityInterstitialRequest,
  signal?: AbortSignal,
): Promise<BrowserShellSecurityInterstitialResponse> {
  if (request.kind === 'captive-portal') {
    await showBrowserMessageBox(sourceWindow, {
      signal,
      type: 'warning',
      title: 'Network sign-in may be required',
      message: 'Network sign-in may be required',
      detail: request.loginUrl
        ? `Chromium detected a captive portal while loading ${displayHost(request.url)}.\nLogin URL: ${request.loginUrl}`
        : `Chromium detected a captive portal while loading ${displayHost(request.url)}.`,
      buttons: ['OK'],
      cancelId: 0,
      defaultId: 0,
      noLink: true,
    })
    return { action: 'acknowledge' }
  }

  if (request.kind === 'https-only-mode') {
    const result = await showBrowserMessageBox(sourceWindow, {
      signal,
      type: 'warning',
      title: 'Use insecure connection?',
      message: 'Use insecure connection?',
      detail: httpsOnlyDetail(request),
      buttons: ['Back', 'Continue'],
      cancelId: 0,
      defaultId: 0,
      noLink: true,
    })
    return result.response === 1 ? { action: 'proceed' } : { action: 'deny' }
  }

  if (request.kind === 'insecure-form') {
    const result = await showBrowserMessageBox(sourceWindow, {
      signal,
      type: 'warning',
      title: 'Submit form insecurely?',
      message: 'Submit form insecurely?',
      detail: insecureFormDetail(request),
      buttons: ['Cancel', 'Send anyway'],
      cancelId: 0,
      defaultId: 0,
      noLink: true,
    })
    return result.response === 1 ? { action: 'proceed' } : { action: 'deny' }
  }

  if (request.kind === 'mixed-form') {
    const result = await showBrowserMessageBox(sourceWindow, {
      signal,
      type: 'warning',
      title: 'Submit form insecurely?',
      message: 'Submit form insecurely?',
      detail: insecureFormDetail(request),
      buttons: ['Cancel', 'Send anyway'],
      cancelId: 0,
      defaultId: 0,
      noLink: true,
    })
    return result.response === 1 ? { action: 'proceed' } : { action: 'deny' }
  }

  if (request.kind === 'malicious-site') {
    const result = await showBrowserMessageBox(sourceWindow, {
      signal,
      type: 'error',
      title: 'Dangerous site blocked',
      message: 'Dangerous site blocked',
      detail: maliciousSiteDetail(request),
      buttons: ['Back', 'Continue'],
      cancelId: 0,
      defaultId: 0,
      noLink: true,
    })
    return result.response === 1 ? { action: 'proceed' } : { action: 'deny' }
  }

  if (request.kind === 'lookalike-url') {
    const result = await showBrowserMessageBox(sourceWindow, {
      signal,
      type: 'warning',
      title: 'Possible deceptive site',
      message: 'Possible deceptive site',
      detail: lookalikeUrlDetail(request),
      buttons: ['Back', 'Continue'],
      cancelId: 0,
      defaultId: 0,
      noLink: true,
    })
    return result.response === 1 ? { action: 'proceed' } : { action: 'deny' }
  }

  if (request.kind === 'ssl-error' && request.isMainFrameRequest === false) {
    return { action: 'deny' }
  }

  const buttons = request.strictEnforcement
    ? ['Back']
    : ['Back', 'Continue']
  const result = await showBrowserMessageBox(sourceWindow, {
    signal,
    type: 'warning',
    title: 'Your connection is not private',
    message: 'Your connection is not private',
    detail: certificateDetail(request),
    buttons,
    cancelId: 0,
    defaultId: 0,
    noLink: true,
  })

  if (!request.strictEnforcement && result.response === 1) {
    return { action: 'proceed' }
  }
  return { action: 'deny' }
}

export function registerSecurityInterstitialHandlers(): void {
  ipcMain.handle(
    SECURITY_INTERSTITIAL_SHOW_CHANNEL,
    async (event, request: BrowserShellSecurityInterstitialRequest): Promise<BrowserShellSecurityInterstitialResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return { action: 'deny' }
      return showSecurityInterstitialDialog(sourceWindow, request)
    },
  )
}
