import {
  DEFAULT_PROJECT_SETTINGS,
  type ProjectEnvironmentVariable,
  type ProjectRunScript,
  type ProjectSettingsState,
} from '@shared/project-settings/contracts'

export type {
  ProjectEnvironmentVariable,
  ProjectRunScript,
  ProjectSettingsState,
} from '@shared/project-settings/contracts'

export const EMPTY_PROJECT_SETTINGS = DEFAULT_PROJECT_SETTINGS

function recordValue(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function normalizedRunScripts(record: Record<string, unknown>, scripts: Record<string, unknown>): ProjectRunScript[] {
  const rows = Array.isArray(scripts.runScripts)
    ? scripts.runScripts
    : Array.isArray(record.actions)
      ? record.actions
      : []
  const normalized = rows.flatMap((candidate): ProjectRunScript[] => {
    const script = recordValue(candidate)
    const id = stringValue(script.id).trim()
    const name = stringValue(script.name || script.label).trim()
    const command = stringValue(script.command).trim()
    return id && name && command ? [{ command, id, name }] : []
  })
  const legacyRun = stringValue(scripts.run).trim()
  return legacyRun && normalized.length === 0
    ? [{ id: 'run-project', name: 'Run project', command: legacyRun }]
    : normalized
}

export function normalizeProjectSettingsState(value: unknown): ProjectSettingsState {
  const record = recordValue(value)
  const git = recordValue(record.git)
  const scripts = recordValue(record.scripts)
  const environmentVariables = Array.isArray(record.environmentVariables)
    ? record.environmentVariables.flatMap((candidate): ProjectEnvironmentVariable[] => {
        const variable = recordValue(candidate)
        const id = stringValue(variable.id).trim()
        const name = stringValue(variable.name).trim()
        if (!id || !name) return []
        return [{
          id,
          name,
          secret: variable.secret === true,
          value: stringValue(variable.value),
        }]
      })
    : []
  const filesSource = Array.isArray(record.filesToCopy)
    ? record.filesToCopy
    : Array.isArray(record.envFiles)
      ? record.envFiles.map((candidate) => recordValue(candidate).path)
      : []

  return {
    environmentVariables,
    filesToCopy: filesSource
      .filter((candidate): candidate is string => typeof candidate === 'string')
      .map((candidate) => candidate.trim())
      .filter(Boolean),
    git: {
      baseRef: stringValue(git.baseRef || git.baseBranch).trim(),
      deleteBranchOnArchive: booleanValue(git.deleteBranchOnArchive, false),
      pushAutoSetupRemote: booleanValue(
        git.pushAutoSetupRemote ?? git.setUpstreamOnPush,
        true,
      ),
      remote: stringValue(git.remote || git.remoteOrigin).trim() || 'origin',
    },
    scripts: {
      archive: stringValue(scripts.archive),
      runScripts: normalizedRunScripts(record, scripts),
      setup: stringValue(scripts.setup),
    },
  }
}
