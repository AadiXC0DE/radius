export interface SearchSite {
  id: string
  name: string
  alias: string
  template: string
  home: string
  color: string
  enabled: boolean
}

export interface AddressFieldSite {
  id: string
  name: string
  keywords: string[]
  color: string
  recent: string[]
}

const language = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).language
const entries = [
  ['Wikipedia', 'wiki', 'en.wikipedia.org', '/w/index.php?search=%s', '64748b'],
  ['YouTube', 'yt', 'www.youtube.com', '/results?search_query=%s', 'ff0033'],
  ['GitHub', 'gh', 'github.com', '/search?q=%s', '8957e5'],
  ['ChatGPT', 'gpt', 'chatgpt.com', '/?q=%s', '10a37f'],
  ['Perplexity', 'pplx', 'www.perplexity.ai', '/search?q=%s', '20808d'],
  ['Google Maps', 'maps', 'maps.google.com', 'https://www.google.com/maps/search/%s', '34a853'],
  ['Google Images', 'img', 'images.google.com', 'https://www.google.com/search?tbm=isch&q=%s', '4285f4'],
  ['Google Translate', 'tr', 'translate.google.com', '/?sl=auto&tl=' + language + '&text=%s&op=translate', '4285f4'],
  ['Stack Overflow', 'so', 'stackoverflow.com', '/search?q=%s', 'f48024'],
  ['Hacker News', 'hn', 'news.ycombinator.com', 'https://hn.algolia.com/?q=%s', 'ff6600'],
  ['Product Hunt', 'ph', 'www.producthunt.com', '/search?q=%s', 'da552f'],
  ['Claude', '', 'claude.ai', '/new?q=%s', 'c96442'],
  ['Gmail', '', 'mail.google.com', '/mail/u/0/#search/%s', 'ea4335'],
  ['Google Drive', 'drive', 'drive.google.com', '/drive/search?q=%s', '34a853'],
  ['Reddit', '', 'www.reddit.com', '/search/?q=%s', 'ff4500'],
  ['X', '', 'x.com', '/search?q=%s', '64748b'],
  ['LinkedIn', '', 'www.linkedin.com', '/search/results/all/?keywords=%s', '0a66c2'],
  ['Apple Developer', 'appledev', 'developer.apple.com', '/search/?q=%s', '147efb'],
  ['MDN', '', 'developer.mozilla.org', '/search?q=%s', '4e9aff'],
  ['npm', '', 'www.npmjs.com', '/search?q=%s', 'cb3837'],
  ['Amazon', '', 'www.amazon.com', '/s?k=%s', 'e47911'],
  ['Spotify', '', 'open.spotify.com', '/search/%s', '1db954'],
  ['Apple Music', '', 'music.apple.com', '/search?term=%s', 'fa243c'],
  ['Twitch', '', 'www.twitch.tv', '/search?term=%s', '9146ff'],
  ['Netflix', '', 'www.netflix.com', '/search?q=%s', 'e50914'],
  ['IMDb', '', 'www.imdb.com', '/find/?q=%s', 'dba506'],
  ['Pinterest', '', 'www.pinterest.com', '/search/pins/?q=%s', 'bd081b'],
  ['Dribbble', '', 'dribbble.com', '/search/%s', 'ea4c89'],
]

export const builtInSites: SearchSite[] = entries.map(([name, alias, id, path, color]) => {
  // Keep the Wikipedia provider ID stable when the Mac's language changes.
  const host = id === 'en.wikipedia.org' ? language + '.wikipedia.org' : id
  const home = 'https://' + host + '/'
  return { id, name, alias, color: '#' + color, enabled: true, home, template: new URL(path, home).href }
})

export function siteKeywords(site: SearchSite): string[] {
  const host = new URL(site.home).hostname.replace(/^www\./, '')
  return [...new Set([site.name, site.alias, host, ...(site.id === 'en.wikipedia.org' ? ['wikipedia.org'] : [])]
    .filter(Boolean).map(key => key.toLowerCase()))]
}

export function validSearchTemplate(template: string): URL {
  if (typeof template !== 'string' || template.length > 4096 || template.split('%s').length !== 2) {
    throw Error('Enter a search address containing one %s in place of the query.')
  }
  let url: URL
  try { url = new URL(template) } catch { throw Error('Enter a valid web search address.') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.origin !== new URL(template.replace('%s', 'search')).origin) throw Error('Enter a web search address.')
  return url
}

export function siteDestination(site: SearchSite, query: string): string {
  return query.trim() ? site.template.replace('%s', () => encodeURIComponent(query.trim())) : site.home
}
