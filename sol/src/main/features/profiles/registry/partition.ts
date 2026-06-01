const PROFILE_PARTITION_PREFIX = 'persist:profile-'

export function buildProfilePartition(profileId: string): string {
  return `${PROFILE_PARTITION_PREFIX}${profileId}`
}

export function isProfilePartition(partition: string): boolean {
  return partition.startsWith(PROFILE_PARTITION_PREFIX)
}
