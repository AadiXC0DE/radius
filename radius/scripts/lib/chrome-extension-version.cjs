'use strict'

const MAX_CHROME_EXTENSION_VERSION_COMPONENT = 65_535

function chromeExtensionVersion(version) {
  const coreVersion = String(version || '0.0.1')
    .trim()
    .split(/[+-]/u, 1)[0]

  const parts = coreVersion
    .split('.')
    .slice(0, 4)
    .map((part) => {
      const numericPrefix = /^\d+/u.exec(part)?.[0]
      const numericValue = Number.parseInt(numericPrefix || '0', 10)
      return String(Math.min(numericValue, MAX_CHROME_EXTENSION_VERSION_COMPONENT))
    })

  while (parts.length < 3) parts.push('0')
  return parts.join('.')
}

module.exports = { chromeExtensionVersion }
