// A transient crypto failure means the persisted state on disk is (as far as
// we know) still valid — only this attempt to reach the OS keychain failed
// (slow, locked, or denying while macOS re-verifies a freshly-updated bundle's
// code signature before honoring the Keychain ACL). Callers must answer
// "unavailable right now" for the current call and retry later; they must
// NEVER clear stored state in response, or a post-auto-update keychain hiccup
// turns into a silent sign-out (ISSUE-0).
export class SecureJsonStoreTransientCryptoError extends Error {}
