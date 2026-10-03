const { app, safeStorage } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

// Test-only synthetic session in an owned temporary profile. Never touch the
// user's keychain or relax the packaged app's encrypted-storage requirement.
if (!process.argv.includes('--use-mock-keychain')) throw new Error('Mock keychain is required')
const profile = process.env.RADIUS_GHOSTTY_TEST_PROFILE
if (!profile || !profile.includes('radius-ghostty-app-e2e-')) throw new Error('Owned test profile is required')
app.setPath('userData', profile)
app.whenReady().then(() => {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Test encryption unavailable')
  const file = join(profile, 'workos-auth-session.json')
  writeFileSync(file, safeStorage.encryptString(readFileSync(file, 'utf8')))
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
