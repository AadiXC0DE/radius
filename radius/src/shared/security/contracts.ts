import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const SECURITY_INTERSTITIAL_SHOW_CHANNEL =
  'browser-shell:security:show-interstitial'

export type BrowserShellSecurityInterstitialKind =
  | 'captive-portal'
  | 'https-only-mode'
  | 'insecure-form'
  | 'lookalike-url'
  | 'malicious-site'
  | 'mixed-form'
  | 'ssl-error'

export interface BrowserShellSecurityCertInfo {
  subject: string
  issuer: string
  serialNumber: string
  validFrom: number
  validTo: number
  fingerprint: string
  isCA: boolean
  isTrustedRoot: boolean
}

export interface BrowserShellSecurityInterstitialRequest {
  kind: BrowserShellSecurityInterstitialKind
  origin: string
  browserSurface?: BrowserShellBrowserSurface
  url: string
  certError?: string
  certInfo?: BrowserShellSecurityCertInfo
  isMainFrameRequest?: boolean
  strictEnforcement?: boolean
  loginUrl?: string
  fallbackUrl?: string
  upgradedUrl?: string
  mode?: string
  netErrorCode?: number
  formAction?: string
  sourceOrigin?: string
  threat?: string
  suggestedUrl?: string
  lookalikeTarget?: string
}

export type BrowserShellSecurityInterstitialResponse =
  | { action: 'acknowledge' }
  | { action: 'deny' }
  | { action: 'proceed'; persist?: boolean }
