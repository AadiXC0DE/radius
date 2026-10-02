import { loadTerminalEngine } from '@renderer/features/terminal/terminal-engine'

// Overlap the verified Wasm engine with downloading/evaluating React, Sentry
// and the terminal UI. Neither blocks native tab creation. Keep this entry
// independent of the main chunk: the internal-page builder preloads both.
void loadTerminalEngine().catch(() => {
  // The engine store preserves the error for the terminal's visible alert.
})
void import('./main').catch(error => {
  const root = document.getElementById('app')
  if (root) {
    root.setAttribute('role', 'alert')
    root.textContent = `Terminal unavailable: ${error instanceof Error ? error.message : String(error)}`
  }
})
