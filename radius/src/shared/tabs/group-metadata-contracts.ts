export const TAB_GROUP_METADATA_GENERATE_CHANNEL = 'browser-shell:generate-tab-group-metadata'
export const TAB_GROUP_METADATA_CANCEL_CHANNEL = 'browser-shell:cancel-tab-group-metadata'

/** IDs only: main derives all metadata from the live native group. */
export type GenerateTabGroupMetadataRequest = {
  requestId: string
  tabIds: number[]
  nativeGroupId: number
}

export type GenerateTabGroupMetadataResponse = {
  title: string | null
  emoji: string | null
}
