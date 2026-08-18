/**
 * Known cookie/consent-banner ACCEPT controls for `tab.radiuswright.dismissConsent()`.
 * Stable framework accept/allow selectors are tried first, then a generic
 * accept-by-role pass (CONSENT_ROLE_NAMES). Accept-only by design — clicking a
 * site's "reject"/"necessary only" is left to the caller as a deliberate choice.
 */
export const CONSENT_SELECTORS = [
  '#onetrust-accept-btn-handler',
  '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
  '#CybotCookiebotDialogBodyButtonAccept',
  '#didomi-notice-agree-button',
  '#truste-consent-button',
  '.osano-cm-accept-all',
  '[data-testid="uc-accept-all-button"]',
  '.qc-cmp2-summary-buttons button[mode="primary"]',
  '.fc-cta-consent',
]

export const CONSENT_ROLE_NAMES = [
  /^accept all cookies$/i,
  /^accept all$/i,
  /^allow all$/i,
  /^i accept$/i,
  /^accept cookies$/i,
  /^accept$/i,
  /^agree$/i,
  /^allow$/i,
  /^got it$/i,
]
