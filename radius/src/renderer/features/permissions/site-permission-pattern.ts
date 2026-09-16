export function sitePatternFromOrigin(origin: string): string {
  try {
    const url = new URL(origin)
    // URL canonicalizes IPv4 and brackets IPv6. Neither permits a domain wildcard.
    if (url.hostname.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) {
      return url.origin
    }
    return url.hostname ? `[*.]${url.hostname}` : origin
  } catch {
    return origin
  }
}
