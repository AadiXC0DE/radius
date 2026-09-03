import type { BrowserShellWorktreeCreationDebugScenario } from '@shared/worktrees/contracts'

let worktreeCreationScenario: BrowserShellWorktreeCreationDebugScenario = 'normal'

export function getWorktreeCreationDebugScenario(): BrowserShellWorktreeCreationDebugScenario {
  return worktreeCreationScenario
}

export function setWorktreeCreationDebugScenario(
  scenario: BrowserShellWorktreeCreationDebugScenario,
): void {
  worktreeCreationScenario = scenario
}
