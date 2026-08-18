export function buildBrowserUserAgent(userAgent: string): string {
  return userAgent
    .replace(/\s(?:Electron|Radius)\/[^\s]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
