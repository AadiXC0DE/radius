/**
 * Known cookie/consent-banner controls for `tab.solwright.dismissConsent()`.
 * Stable framework selectors are tried first, then a generic accept-by-role
 * pass. Ordered accept-first (the reliable unblock); callers wanting "reject"
 * can still click a specific control themselves.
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
  '#onetrust-reject-all-handler',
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
