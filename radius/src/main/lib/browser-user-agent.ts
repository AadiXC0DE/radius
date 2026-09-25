/**
 * Present the browser to sites the way Chrome does. Electron's default UA
 * carries product tokens (`Electron/44…`, `Radius/…`) and the full Chromium
 * build (`Chrome/152.0.7977.76`); Chrome itself has sent a reduced UA since
 * v101 (`Chrome/152.0.0.0`), so a full build number is a reliable "not Chrome"
 * signal for bot scoring (AWS WAF and Cloudflare challenged fresh Radius
 * profiles on IMDb, Backcountry, Micro Center and cars.com; Sep 2026 eval).
 * The full version stays available to sites through UA client hints.
 */
export function buildBrowserUserAgent(userAgent: string): string {
  return userAgent
    .replace(/\s(?:Electron|Radius)\/[^\s]+/g, '')
    .replace(/(\sChrome\/\d+)\.\d+\.\d+\.\d+/, '$1.0.0.0')
    .replace(/\s+/g, ' ')
    .trim()
}
