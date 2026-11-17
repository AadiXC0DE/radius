/** Chromium rejects subdomain wildcards on IP literals. Keep domain rules
 * host-wide, but use an exact host pattern for IPv4 and bracketed IPv6. */
export function siteContentSettingPattern(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) return null
    const host = parsed.hostname
    return host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : `[*.]${host}`
  } catch {
    return null
  }
}
