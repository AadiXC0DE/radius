/** Public discovery metadata only. Reading this catalog never unlocks a source. */
export const CHROMIUM_IMPORT_SOURCES = {
  dia: { name: 'Dia', roots: ['Dia/User Data'], service: 'Dia Safe Storage' },
  chrome: {
    name: 'Chrome',
    roots: [
      'Google/Chrome',
      'Google/Chrome Beta',
      'Google/Chrome Dev',
      'Google/Chrome Canary',
    ],
    service: 'Chrome Safe Storage',
  },
  arc: { name: 'Arc', roots: ['Arc/User Data'], service: 'Arc Safe Storage' },
  aside: {
    name: 'Aside',
    roots: ['Aside', 'Aside/User Data'],
    service: 'Aside Safe Storage',
  },
  comet: {
    name: 'Comet',
    roots: ['Comet', 'Comet/User Data'],
    service: 'Comet Safe Storage',
  },
  brave: {
    name: 'Brave',
    roots: [
      'BraveSoftware/Brave-Browser',
      'BraveSoftware/Brave-Browser-Beta',
      'BraveSoftware/Brave-Browser-Nightly',
    ],
    service: 'Brave Safe Storage',
  },
  edge: {
    name: 'Edge',
    roots: ['Microsoft Edge'],
    service: 'Microsoft Edge Safe Storage',
  },
  vivaldi: {
    name: 'Vivaldi',
    roots: ['Vivaldi'],
    service: 'Vivaldi Safe Storage',
  },
  chromium: {
    name: 'Chromium',
    roots: ['Chromium'],
    service: 'Chromium Safe Storage',
  },
  helium: {
    name: 'Helium',
    roots: ['net.imput.helium'],
    service: 'Helium Storage Key',
  },
} as const
export type ChromiumImportSource = keyof typeof CHROMIUM_IMPORT_SOURCES
export function isChromiumImportSource(
  source: string,
): source is ChromiumImportSource {
  return Object.hasOwn(CHROMIUM_IMPORT_SOURCES, source)
}
