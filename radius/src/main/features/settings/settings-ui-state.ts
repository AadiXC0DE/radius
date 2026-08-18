export type NativeSettingsUpdatePhase = 'idle' | 'checking' | 'checked'

let nativeSettingsUpdatePhase: NativeSettingsUpdatePhase = 'idle'

export function getNativeSettingsUpdatePhase(): NativeSettingsUpdatePhase {
  return nativeSettingsUpdatePhase
}

export function setNativeSettingsUpdatePhase(phase: NativeSettingsUpdatePhase): void {
  nativeSettingsUpdatePhase = phase
}
