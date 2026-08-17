export function buildBrowserUserAgent(userAgent: string): string {
  return userAgent
    .replace(/\s(?:Electron|Radius|Sol)\/[^\s]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
