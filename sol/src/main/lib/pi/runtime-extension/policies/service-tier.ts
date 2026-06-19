export type PiProviderServiceTier = 'default' | 'priority'

export function serviceTierForPiSpeed(speed?: string | null): PiProviderServiceTier {
  return speed === 'fast' ? 'priority' : 'default'
}
