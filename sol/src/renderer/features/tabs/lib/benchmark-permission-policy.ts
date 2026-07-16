export type BenchmarkPermissionPolicy = 'default' | 'block'

export const BENCHMARK_BLOCKED_PERMISSION_TYPES = [
  'notifications',
  'geolocation',
  'media-stream-camera',
  'media-stream-mic',
  'midi',
  'midi-sysex',
  'sensors',
  'clipboard-read-write',
] as const

type BenchmarkContentSettings = {
  setDefault(type: string, value: string): Promise<void>
  getDefault(type: string): Promise<unknown>
}

type BenchmarkPermissionWebContents = {
  contentSettings?: BenchmarkContentSettings
}

export type BenchmarkPermissionPolicyResult = {
  policy: BenchmarkPermissionPolicy
  appliedTypes: string[]
  verifiedTypes: string[]
}

export async function applyBenchmarkPermissionPolicy(
  webContents: BenchmarkPermissionWebContents | null | undefined,
  policy: BenchmarkPermissionPolicy,
): Promise<BenchmarkPermissionPolicyResult> {
  if (policy === 'default') {
    return { policy, appliedTypes: [], verifiedTypes: [] }
  }

  const contentSettings = webContents?.contentSettings
  if (!contentSettings) {
    throw new Error('Benchmark permission policy requires native webContents.contentSettings')
  }

  const appliedTypes: string[] = []
  for (const type of BENCHMARK_BLOCKED_PERMISSION_TYPES) {
    try {
      await contentSettings.setDefault(type, 'block')
    } catch (error) {
      throw new Error(
        `Failed to block benchmark permission default for ${type}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    appliedTypes.push(type)
  }

  const verifiedTypes: string[] = []
  for (const type of BENCHMARK_BLOCKED_PERMISSION_TYPES) {
    let value: unknown
    try {
      value = await contentSettings.getDefault(type)
    } catch (error) {
      throw new Error(
        `Failed to verify benchmark permission default for ${type}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (value !== 'block') {
      throw new Error(`Chromium did not persist blocked benchmark permission default for ${type}`)
    }
    verifiedTypes.push(type)
  }

  return { policy, appliedTypes, verifiedTypes }
}
