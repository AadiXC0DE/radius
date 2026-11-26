import { computerKindIn, type AddProjectDialogComputerKind } from '@shared/workspaces/add-project'

import { runScript, type Place } from './host.ts'

/** Prints the model name macOS gives the Mac it runs on: "Mac mini", "MacBook Pro". */
const MODEL_NAME_SCRIPT = "/usr/sbin/system_profiler SPHardwareDataType 2>/dev/null | sed -n 's/^ *Model Name: //p'"

/**
 * What kind of Mac the one at a place is, as that Mac says, for the picture
 * beside its name. Null when it could not be asked or names no kind known here.
 */
export async function readComputerKind(place: Place): Promise<AddProjectDialogComputerKind | null> {
  const result = await runScript(place, MODEL_NAME_SCRIPT, [], { timeoutMs: 20_000 })
  if (result.status !== 0) return null
  const model = result.stdout.split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? ''
  return computerKindIn(model)
}
