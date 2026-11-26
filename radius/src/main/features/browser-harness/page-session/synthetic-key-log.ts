// Recent agent key presses, kept so the About menu item can report what the
// agent sent just before the panel opened. A synthetic Cmd+<key> that the page
// leaves unhandled used to reach the main menu with empty characters, which
// matches About's empty key equivalent and opened the About panel.

export type SyntheticKeyLogEntry = {
  at: number
  webContentsId: number
  key: string
  modifiers: string[]
}

const MAX_ENTRIES = 20
const entries: SyntheticKeyLogEntry[] = []

export function recordSyntheticKey(entry: SyntheticKeyLogEntry): void {
  entries.push(entry)
  if (entries.length > MAX_ENTRIES) entries.shift()
  console.info('[synthetic-key] dispatch', JSON.stringify(entry))
}

export function recentSyntheticKeys(withinMs: number, now = Date.now()): SyntheticKeyLogEntry[] {
  return entries.filter((entry) => now - entry.at <= withinMs)
}
