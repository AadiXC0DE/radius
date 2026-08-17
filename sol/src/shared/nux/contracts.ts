export type BrowserShellNuxStampVariant = 'gray' | 'color'
export type BrowserShellNuxStampRarity = 'common' | 'uncommon' | 'rare' | 'legendary'

export interface BrowserShellNuxStampAsset {
  variant: BrowserShellNuxStampVariant
  url: string
  width: number
  height: number
}

export interface BrowserShellNuxPersonalizedStamp {
  id: string
  displayName: string
  city: string
  country: string
  continent: string
  rarity?: BrowserShellNuxStampRarity
  dropRatePercent?: number
  asset: BrowserShellNuxStampAsset
  grayAsset?: BrowserShellNuxStampAsset
  colorAsset?: BrowserShellNuxStampAsset
}

export interface BrowserShellNuxPersonalizedStampLocation {
  city?: string
  country?: string
  continent?: string
  region?: string
}

export type BrowserShellNuxPersonalizedStampFailureReason =
  | 'missing-config'
  | 'not-found'
  | 'network-error'
  | 'invalid-response'

export type BrowserShellNuxPersonalizedStampResult =
  | {
      success: true
      stamp: BrowserShellNuxPersonalizedStamp
      location?: BrowserShellNuxPersonalizedStampLocation
    }
  | {
      success: false
      reason: BrowserShellNuxPersonalizedStampFailureReason
      error: string
      location?: BrowserShellNuxPersonalizedStampLocation
    }
