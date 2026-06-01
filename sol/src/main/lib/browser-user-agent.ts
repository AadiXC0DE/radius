export function buildBrowserUserAgent(userAgent: string): string {
  return userAgent
    .replace(/\s(?:Electron|Sol)\/[^\s]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
